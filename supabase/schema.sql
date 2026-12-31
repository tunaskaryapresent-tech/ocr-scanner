-- =====================================================================
-- KlikDo SaaS Database Schema (Supabase PostgreSQL)
-- Jalankan sekali di Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =====================================================================

create extension if not exists pgcrypto;

-- 1. Tabel Profil Pengguna (terhubung otomatis dengan Google Auth)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text,
  avatar_url text,
  role text not null default 'user' check (role in ('user', 'admin')),
  plan text not null default 'free' check (plan in ('free', 'monthly', 'yearly')),
  pro_expires_at timestamptz,
  -- Paket Pro Windows: scan dari mesin aktif sampai waktu ini (tidak pernah melewati pro_expires_at)
  windows_expires_at timestamptz,
  monthly_exports integer not null default 0,
  export_month text,
  device_info text,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_email on public.profiles (lower(email));
create index if not exists idx_profiles_plan_exp on public.profiles (plan, pro_expires_at);
create index if not exists idx_profiles_created on public.profiles (created_at desc);

-- 2. Tabel Transaksi Pembayaran
-- Kolom qr_*, midtrans_*, dan expires_at berasal dari QRIS Midtrans yang sudah tidak dipakai
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  user_email text not null,
  plan text not null check (plan in ('monthly', 'yearly', 'windows_monthly', 'windows_yearly')),
  amount integer not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'failed', 'cancelled')),
  payment_type text not null default 'qris',
  midtrans_transaction_id text,
  qr_url text,
  qr_string text,
  expires_at timestamptz,
  paid_at timestamptz,
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Transfer manual (SeaBank, BRI, ShopeePay): pembeli mengunggah bukti, admin mengaktifkan Pro.
-- Statusnya "pending" sampai admin memutuskan; "failed" berarti buktinya ditolak dengan admin_note.
alter table public.transactions
  -- Harga paket tanpa biaya tambahan, dasar komisi affiliate. Kosong berarti sama dengan amount.
  add column if not exists base_amount integer,
  -- Rekening tujuan saat pesanan dibuat: {"bank", "number", "name"}
  add column if not exists transfer_account jsonb,
  add column if not exists sender_name text,
  -- Lokasi foto di bucket payment-proofs
  add column if not exists proof_path text,
  add column if not exists proof_uploaded_at timestamptz,
  add column if not exists admin_note text;

-- Satu akun hanya punya satu pesanan transfer yang menunggu
create unique index if not exists idx_transactions_open_transfer
  on public.transactions (user_id) where payment_type = 'transfer' and status = 'pending';

create index if not exists idx_transactions_user on public.transactions (user_id, created_at desc);
create index if not exists idx_transactions_status on public.transactions (status, created_at desc);
create index if not exists idx_transactions_paid_at on public.transactions (paid_at desc);

-- 3. Trigger otomatis buat/update profil setiap user login Google
create or replace function public.handle_klikdo_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, last_seen_at, updated_at)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1)),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'),
    now(),
    now()
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    last_seen_at = now(),
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_klikdo_auth_user_created on auth.users;
create trigger on_klikdo_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_klikdo_auth_user();

-- 4. Row Level Security (RLS)
-- User hanya boleh membaca profil & transaksinya sendiri.
-- Perubahan status Pro, role Admin, dan transaksi hanya boleh dilakukan oleh Backend Vercel (Service Role Key).
alter table public.profiles enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Users can read own transactions" on public.transactions;
create policy "Users can read own transactions"
  on public.transactions for select
  using (auth.uid() = user_id);

-- 5. Aktivasi Pro yang aman diulang
-- Menandai transaksi "paid" DAN menambah masa Pro dalam satu transaksi database: keduanya berhasil
-- atau keduanya batal. Baris transaksi dikunci, jadi webhook dan polling yang datang bersamaan
-- atau berulang tidak pernah menambah masa Pro dua kali. Komisi affiliate (bagian 6) dicatat di
-- transaksi database yang sama, jadi satu pembayaran tidak pernah memberi komisi dua kali.
drop function if exists public.settle_paid_transaction(text, integer, text, text, jsonb);
create or replace function public.settle_paid_transaction(
  p_order_id text,
  p_days integer,
  p_payment_type text default null,
  p_midtrans_transaction_id text default null,
  p_raw_payload jsonb default null,
  p_commission_percent integer default 0,
  p_commission_first_only boolean default false
)
returns setof public.profiles
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx public.transactions%rowtype;
  v_windows boolean;
  v_base integer;
begin
  if p_days is null or p_days <= 0 then
    raise exception 'p_days must be positive';
  end if;

  select * into v_tx from public.transactions where order_id = p_order_id for update;
  if not found then
    raise exception 'transaction % not found', p_order_id;
  end if;

  if v_tx.status <> 'paid' then
    -- Pajak atau biaya layanan tidak ikut menghasilkan komisi
    v_base := coalesce(v_tx.base_amount, v_tx.amount);
    v_windows := v_tx.plan in ('windows_monthly', 'windows_yearly');
    -- Paket Windows menambah masa Pro dan masa scan dari mesin sekaligus, jadi sisa Pro tidak hangus
    update public.profiles set
      plan = case
        when v_windows and plan = 'yearly' and pro_expires_at > now() then plan
        else replace(v_tx.plan, 'windows_', '')
      end,
      pro_expires_at = greatest(coalesce(pro_expires_at, now()), now()) + make_interval(days => p_days),
      windows_expires_at = case
        when v_windows then greatest(coalesce(windows_expires_at, now()), now()) + make_interval(days => p_days)
        else windows_expires_at
      end,
      updated_at = now()
    where id = v_tx.user_id;
    if not found then
      raise exception 'profile for transaction % not found', p_order_id;
    end if;

    update public.transactions set
      status = 'paid',
      paid_at = now(),
      payment_type = coalesce(p_payment_type, payment_type),
      midtrans_transaction_id = coalesce(p_midtrans_transaction_id, midtrans_transaction_id),
      raw_payload = coalesce(p_raw_payload, raw_payload),
      updated_at = now()
    where id = v_tx.id;

    -- Baris profil pembayar sudah terkunci di atas, jadi dua pembayaran bersamaan tetap berurutan
    insert into public.affiliate_commissions
      (order_id, inviter_id, invitee_id, plan, payment_amount, percent, amount)
    select v_tx.order_id, r.inviter_id, r.invitee_id, v_tx.plan, v_base,
      p_commission_percent, v_base * p_commission_percent / 100
    from public.referrals r
    where r.invitee_id = v_tx.user_id
      and v_base * p_commission_percent / 100 > 0
      and not (p_commission_first_only and exists (
        select 1 from public.affiliate_commissions c where c.invitee_id = r.invitee_id
      ));
  end if;

  return query select * from public.profiles where id = v_tx.user_id;
end;
$$;

-- Hanya backend (Service Role Key) yang boleh memanggil fungsi ini
revoke all on function public.settle_paid_transaction(text, integer, text, text, jsonb, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.settle_paid_transaction(text, integer, text, text, jsonb, integer, boolean)
  to service_role;

-- 6. Affiliate KlikDo
-- Teman yang diajak mendapat hari Pro, pengajaknya mendapat komisi saat teman itu membayar Pro.
-- Semua fungsi di sini hanya dipanggil backend; aturannya dikirim dari api/_lib/referral.ts.
create table if not exists public.referral_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code text unique not null check (code ~ '^[A-Z2-9]{6}$'),
  device_id text,
  created_at timestamptz not null default now()
);

-- Satu baris per akun yang diajak
create table if not exists public.referrals (
  invitee_id uuid primary key references public.profiles(id) on delete cascade,
  inviter_id uuid not null references public.profiles(id) on delete cascade,
  device_id text unique not null,
  created_at timestamptz not null default now(),
  -- Catatan Ajak Teman lama (pengajak dapat 7 hari Pro), tidak dipakai lagi
  active_at timestamptz,
  inviter_rewarded_at timestamptz,
  check (invitee_id <> inviter_id)
);

create index if not exists idx_referrals_inviter on public.referrals (inviter_id, inviter_rewarded_at);

-- RLS aktif tanpa policy: tidak bisa dibaca langsung dari aplikasi
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;

create or replace function public.grant_pro_days(p_user uuid, p_days integer)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.profiles set
    plan = case when plan <> 'free' and pro_expires_at > now() then plan else 'monthly' end,
    pro_expires_at = case when plan <> 'free' then greatest(coalesce(pro_expires_at, now()), now()) else now() end
      + make_interval(days => p_days),
    updated_at = now()
  where id = p_user;
$$;

-- Memakai kode ajakan. Hasil: 'ok', atau alasan penolakan.
create or replace function public.claim_referral(
  p_invitee uuid,
  p_code text,
  p_device_id text,
  p_days integer,
  p_new_account_days integer
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_code public.referral_codes%rowtype;
  v_invitee_created timestamptz;
  v_inviter_created timestamptz;
begin
  select created_at into v_invitee_created
    from public.profiles where id = p_invitee for no key update;
  if not found then
    raise exception 'profile % not found', p_invitee;
  end if;

  if exists (select 1 from public.referrals where invitee_id = p_invitee) then
    return 'already_claimed';
  end if;

  select * into v_code from public.referral_codes where code = p_code;
  if not found then
    return 'unknown_code';
  end if;
  if v_code.user_id = p_invitee then
    return 'own_code';
  end if;

  if v_invitee_created < now() - make_interval(days => p_new_account_days) then
    return 'not_new';
  end if;
  -- Pengajak harus akun yang lebih lama, supaya dua akun tidak saling mengajak
  select created_at into v_inviter_created from public.profiles where id = v_code.user_id;
  if v_inviter_created >= v_invitee_created then
    return 'not_new';
  end if;

  if v_code.device_id = p_device_id then
    return 'device_used';
  end if;
  begin
    insert into public.referrals (invitee_id, inviter_id, device_id)
    values (p_invitee, v_code.user_id, p_device_id);
  exception when unique_violation then
    return 'device_used';
  end;

  perform public.grant_pro_days(p_invitee, p_days);
  return 'ok';
end;
$$;

-- Permintaan pencairan komisi. Admin mentransfer sendiri, lalu menandainya di Portal Admin.
create table if not exists public.affiliate_payouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null check (amount > 0),
  method text not null,
  account_number text not null,
  account_name text not null,
  status text not null default 'requested' check (status in ('requested', 'paid', 'rejected')),
  note text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists idx_affiliate_payouts_user on public.affiliate_payouts (user_id, created_at desc);
-- Satu akun hanya bisa punya satu permintaan yang menunggu
create unique index if not exists idx_affiliate_payouts_open
  on public.affiliate_payouts (user_id) where status = 'requested';

-- Satu baris per pembayaran yang memberi komisi. Tetap ada walau akun teman dihapus.
create table if not exists public.affiliate_commissions (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null,
  inviter_id uuid not null references public.profiles(id) on delete cascade,
  invitee_id uuid references public.profiles(id) on delete set null,
  plan text not null,
  payment_amount integer not null,
  percent integer not null,
  amount integer not null check (amount > 0),
  -- Terisi selama komisi ikut pencairan yang menunggu atau sudah dibayar
  payout_id uuid references public.affiliate_payouts(id) on delete set null,
  -- Dibatalkan admin, misalnya karena pembayaran dikembalikan atau akun palsu
  voided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_affiliate_commissions_inviter
  on public.affiliate_commissions (inviter_id, created_at desc);
create index if not exists idx_affiliate_commissions_invitee on public.affiliate_commissions (invitee_id);
create index if not exists idx_affiliate_commissions_payout on public.affiliate_commissions (payout_id);

alter table public.affiliate_payouts enable row level security;
alter table public.affiliate_commissions enable row level security;

-- Fungsi hadiah 7 hari untuk pengajak, diganti komisi
drop function if exists public.mark_referral_active(uuid, integer, integer, integer);
drop function if exists public.settle_referral_rewards(uuid, integer, integer, integer);

create or replace function public.affiliate_summary(p_user uuid)
returns table (friends bigint, subscribers bigint, balance bigint, in_payout bigint, paid_out bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select
    (select count(*) from public.referrals r where r.inviter_id = p_user),
    count(distinct c.invitee_id),
    coalesce(sum(c.amount) filter (where c.payout_id is null), 0),
    coalesce(sum(c.amount) filter (where p.status = 'requested'), 0),
    coalesce(sum(c.amount) filter (where p.status = 'paid'), 0)
  from public.affiliate_commissions c
  left join public.affiliate_payouts p on p.id = c.payout_id
  where c.inviter_id = p_user and c.voided_at is null;
$$;

-- Mencairkan seluruh saldo. Hasil: 'ok', 'already_requested', atau 'below_minimum'.
create or replace function public.request_affiliate_payout(
  p_user uuid,
  p_minimum integer,
  p_method text,
  p_account_number text,
  p_account_name text
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_ids uuid[];
  v_total integer;
  v_payout uuid;
begin
  -- Kunci profil, supaya dua permintaan bersamaan tidak mencairkan saldo yang sama
  perform 1 from public.profiles where id = p_user for no key update;
  if not found then
    raise exception 'profile % not found', p_user;
  end if;
  if exists (select 1 from public.affiliate_payouts where user_id = p_user and status = 'requested') then
    return 'already_requested';
  end if;

  select array_agg(c.id), coalesce(sum(c.amount), 0) into v_ids, v_total
  from (
    select id, amount from public.affiliate_commissions
    where inviter_id = p_user and payout_id is null and voided_at is null
    for update
  ) c;
  if v_total < greatest(p_minimum, 1) then
    return 'below_minimum';
  end if;

  insert into public.affiliate_payouts (user_id, amount, method, account_number, account_name)
  values (p_user, v_total, p_method, p_account_number, p_account_name)
  returning id into v_payout;
  update public.affiliate_commissions set payout_id = v_payout where id = any (v_ids);
  return 'ok';
end;
$$;

-- Admin menandai pencairan sudah ditransfer, atau menolaknya sehingga saldonya kembali.
-- Hasil: false jika pencairan tidak ada atau sudah selesai.
create or replace function public.finish_affiliate_payout(p_payout uuid, p_paid boolean, p_note text)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.affiliate_payouts set
    status = case when p_paid then 'paid' else 'rejected' end,
    note = p_note,
    finished_at = now()
  where id = p_payout and status = 'requested';
  if not found then
    return false;
  end if;
  if not p_paid then
    update public.affiliate_commissions set payout_id = null where payout_id = p_payout;
  end if;
  return true;
end;
$$;

-- Membatalkan satu komisi yang belum ikut pencairan
create or replace function public.void_affiliate_commission(p_commission uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.affiliate_commissions set voided_at = now()
  where id = p_commission and payout_id is null and voided_at is null;
  return found;
end;
$$;

revoke all on table public.referral_codes, public.referrals from anon, authenticated;
grant select, insert, update, delete on table public.referral_codes, public.referrals to service_role;
revoke all on function public.grant_pro_days(uuid, integer) from public, anon, authenticated;
revoke all on function public.claim_referral(uuid, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.grant_pro_days(uuid, integer) to service_role;
grant execute on function public.claim_referral(uuid, text, text, integer, integer) to service_role;

revoke all on table public.affiliate_payouts, public.affiliate_commissions from anon, authenticated;
grant select, insert, update, delete on table public.affiliate_payouts, public.affiliate_commissions to service_role;
revoke all on function public.affiliate_summary(uuid) from public, anon, authenticated;
revoke all on function public.request_affiliate_payout(uuid, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.finish_affiliate_payout(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.void_affiliate_commission(uuid) from public, anon, authenticated;
grant execute on function public.affiliate_summary(uuid) to service_role;
grant execute on function public.request_affiliate_payout(uuid, integer, text, text, text) to service_role;
grant execute on function public.finish_affiliate_payout(uuid, boolean, text) to service_role;
grant execute on function public.void_affiliate_commission(uuid) to service_role;

-- =====================================================================
-- Kirim ke Perangkat: saluran Realtime pribadi per akun ("devices:<id pengguna>")
-- =====================================================================
-- Saluran ini hanya menunjukkan perangkat yang online dan meneruskan data sambungan. Isi file
-- dikirim langsung antar perangkat. Tanpa aturan ini Supabase menolak semua yang mencoba masuk.
drop policy if exists "Own devices can listen" on realtime.messages;
create policy "Own devices can listen" on realtime.messages
  for select to authenticated
  using (
    extension in ('broadcast', 'presence')
    and (select realtime.topic()) = 'devices:' || (select auth.uid())::text
  );

drop policy if exists "Own devices can send" on realtime.messages;
create policy "Own devices can send" on realtime.messages
  for insert to authenticated
  with check (
    extension in ('broadcast', 'presence')
    and (select realtime.topic()) = 'devices:' || (select auth.uid())::text
  );

-- =====================================================================
-- Komputer Windows yang memakai scan dari mesin (paket Pro Windows)
-- =====================================================================
create table if not exists public.windows_devices (
  user_id uuid not null references public.profiles(id) on delete cascade,
  device_id text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

-- RLS aktif tanpa policy: hanya backend yang membaca dan mengubahnya
alter table public.windows_devices enable row level security;
revoke all on table public.windows_devices from anon, authenticated;
grant select, insert, update, delete on table public.windows_devices to service_role;

-- Mendaftarkan komputer, paling banyak p_max per akun. Hasil: true jika komputer ini boleh dipakai.
create or replace function public.register_windows_device(
  p_user uuid,
  p_device_id text,
  p_max integer
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Kunci profil, supaya dua komputer yang mendaftar bersamaan tidak melewati batas
  perform 1 from public.profiles where id = p_user for no key update;
  if not found then
    raise exception 'profile % not found', p_user;
  end if;

  update public.windows_devices set last_used_at = now()
    where user_id = p_user and device_id = p_device_id;
  if found then
    return true;
  end if;

  if (select count(*) from public.windows_devices where user_id = p_user) >= p_max then
    return false;
  end if;
  insert into public.windows_devices (user_id, device_id) values (p_user, p_device_id);
  return true;
end;
$$;

revoke all on function public.register_windows_device(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.register_windows_device(uuid, text, integer) to service_role;

-- =====================================================================
-- Transfer manual: rekening tujuan, biaya tambahan, dan foto bukti transfer
-- =====================================================================
-- Diisi dari Portal Admin -> Transfer. Nomor rekening tidak pernah ditulis di kode.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- RLS aktif tanpa policy: hanya backend yang membaca dan mengubahnya
alter table public.app_settings enable row level security;
revoke all on table public.app_settings from anon, authenticated;
grant select, insert, update, delete on table public.app_settings to service_role;

-- Bucket privat tanpa policy: foto hanya bisa dibuka admin lewat tautan sementara dari backend
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 3145728, array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- =====================================================================
-- Laporan error aplikasi, dikirim tanpa identitas pengguna lewat api/errors.ts
-- =====================================================================
create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  fingerprint text unique not null,
  message text not null,
  stack text not null default '',
  platform text not null default '',
  path text not null default '',
  count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists idx_app_errors_last_seen on public.app_errors (last_seen_at desc);

-- RLS aktif tanpa policy: hanya backend yang membaca dan mengubahnya
alter table public.app_errors enable row level security;
revoke all on table public.app_errors from anon, authenticated;
grant select, insert, update, delete on table public.app_errors to service_role;

-- Error yang sama hanya menambah hitungan. Tabel berhenti di 200 baris, supaya tidak bisa dibanjiri.
create or replace function public.report_app_error(
  p_fingerprint text,
  p_message text,
  p_stack text,
  p_platform text,
  p_path text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.app_errors set count = count + 1, last_seen_at = now(), stack = p_stack, path = p_path
    where fingerprint = p_fingerprint;
  if found or (select count(*) from public.app_errors) >= 200 then
    return;
  end if;
  insert into public.app_errors (fingerprint, message, stack, platform, path)
    values (p_fingerprint, p_message, p_stack, p_platform, p_path)
    on conflict (fingerprint) do update set count = app_errors.count + 1, last_seen_at = now();
end;
$$;

revoke all on function public.report_app_error(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.report_app_error(text, text, text, text, text) to service_role;

-- =====================================================================
-- Kuota gratis per perangkat dan per akun, supaya pasang ulang tidak memberi jatah baru
-- =====================================================================
create table if not exists public.free_usage (
  -- "a:<hash>" perangkat Android, "w:KD-XXXXXX" browser atau Windows, "u:<uuid>" akun Google
  owner text not null,
  month text not null,
  count integer not null default 0,
  platform text not null default '',
  -- Sidik alamat IP terakhir. IP aslinya tidak disimpan.
  network text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (owner, month)
);

create index if not exists idx_free_usage_network on public.free_usage (month, network);

-- RLS aktif tanpa policy: hanya backend yang membaca dan mengubahnya
alter table public.free_usage enable row level security;
revoke all on table public.free_usage from anon, authenticated;
grant select, insert, update, delete on table public.free_usage to service_role;

-- Menyimpan hitungan terbesar dari HP dan server untuk setiap pemilik, lalu mengembalikannya.
-- Aman dipanggil berulang: laporan yang sama tidak menambah hitungan.
create or replace function public.sync_free_usage(
  p_owners text[],
  p_month text,
  p_count integer,
  p_platform text,
  p_network text
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_total integer;
begin
  select greatest(p_count, coalesce(max(count), 0)) into v_total
    from public.free_usage where month = p_month and owner = any(p_owners);

  -- Satu jaringan tidak bisa membanjiri tabel dengan perangkat palsu
  if (select count(*) from public.free_usage where month = p_month and network = p_network) >= 1000 then
    update public.free_usage set count = greatest(count, v_total), last_seen_at = now()
      where month = p_month and owner = any(p_owners);
    return v_total;
  end if;

  insert into public.free_usage (owner, month, count, platform, network)
    select o, p_month, v_total, p_platform, p_network from (select distinct unnest(p_owners) as o order by 1) x
    on conflict (owner, month) do update set
      count = greatest(free_usage.count, excluded.count),
      platform = excluded.platform,
      network = excluded.network,
      last_seen_at = now();
  return v_total;
end;
$$;

revoke all on function public.sync_free_usage(text[], text, integer, text, text) from public, anon, authenticated;
grant execute on function public.sync_free_usage(text[], text, integer, text, text) to service_role;
