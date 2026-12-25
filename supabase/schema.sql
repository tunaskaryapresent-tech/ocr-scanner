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

-- 2. Tabel Transaksi Pembayaran Midtrans QRIS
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
-- atau berulang tidak pernah menambah masa Pro dua kali.
create or replace function public.settle_paid_transaction(
  p_order_id text,
  p_days integer,
  p_payment_type text default null,
  p_midtrans_transaction_id text default null,
  p_raw_payload jsonb default null
)
returns setof public.profiles
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx public.transactions%rowtype;
  v_windows boolean;
begin
  if p_days is null or p_days <= 0 then
    raise exception 'p_days must be positive';
  end if;

  select * into v_tx from public.transactions where order_id = p_order_id for update;
  if not found then
    raise exception 'transaction % not found', p_order_id;
  end if;

  if v_tx.status <> 'paid' then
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
  end if;

  return query select * from public.profiles where id = v_tx.user_id;
end;
$$;

-- Hanya backend (Service Role Key) yang boleh memanggil fungsi ini
revoke all on function public.settle_paid_transaction(text, integer, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.settle_paid_transaction(text, integer, text, text, jsonb)
  to service_role;

-- 6. Ajak Teman
-- Teman yang diajak dan pengajaknya sama-sama mendapat hari Pro. Semua fungsi di sini hanya
-- dipanggil backend; batas dan jumlah hari dikirim dari api/_lib/referral.ts.
create table if not exists public.referral_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code text unique not null check (code ~ '^[A-Z2-9]{6}$'),
  device_id text,
  created_at timestamptz not null default now()
);

-- Satu baris per akun yang diajak. Baris ini tetap disimpan setelah hadiah diberikan, sehingga
-- pembayaran di tabel transactions selalu bisa ditelusuri ke pengajaknya.
create table if not exists public.referrals (
  invitee_id uuid primary key references public.profiles(id) on delete cascade,
  inviter_id uuid not null references public.profiles(id) on delete cascade,
  device_id text unique not null,
  created_at timestamptz not null default now(),
  -- Saat teman menyimpan dokumen pertamanya; sejak itu pengajak berhak atas hadiah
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

-- Memberi hadiah pengajak untuk teman yang sudah aktif, paling banyak p_max_rewards per
-- p_window_days hari. Sisanya tetap menunggu dan diberikan pada panggilan berikutnya.
create or replace function public.settle_referral_rewards(
  p_inviter uuid,
  p_days integer,
  p_max_rewards integer,
  p_window_days integer
)
returns table (friends bigint, rewarded bigint)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_recent integer;
  v_granted integer;
begin
  -- Kunci profil pengajak, supaya dua panggilan bersamaan tidak melewati batas
  perform 1 from public.profiles where id = p_inviter for no key update;

  select count(*) into v_recent from public.referrals r
    where r.inviter_id = p_inviter
      and r.inviter_rewarded_at > now() - make_interval(days => p_window_days);

  update public.referrals set inviter_rewarded_at = now()
  where invitee_id in (
    select r.invitee_id from public.referrals r
    where r.inviter_id = p_inviter and r.active_at is not null and r.inviter_rewarded_at is null
    order by r.active_at
    limit greatest(p_max_rewards - v_recent, 0)
  );
  get diagnostics v_granted = row_count;
  if v_granted > 0 then
    perform public.grant_pro_days(p_inviter, p_days * v_granted);
  end if;

  return query select count(*), count(r.inviter_rewarded_at)
    from public.referrals r where r.inviter_id = p_inviter;
end;
$$;

-- Dipanggil saat pengguna menyimpan dokumen; hanya dokumen pertama teman yang diajak yang berpengaruh
create or replace function public.mark_referral_active(
  p_invitee uuid,
  p_days integer,
  p_max_rewards integer,
  p_window_days integer
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_inviter uuid;
begin
  select inviter_id into v_inviter
    from public.referrals where invitee_id = p_invitee and active_at is null;
  if not found then
    return;
  end if;
  -- Urutan kunci sama dengan settle_referral_rewards: profil pengajak dulu, baru referrals
  perform 1 from public.profiles where id = v_inviter for no key update;
  update public.referrals set active_at = now() where invitee_id = p_invitee and active_at is null;
  perform public.settle_referral_rewards(v_inviter, p_days, p_max_rewards, p_window_days);
end;
$$;

revoke all on table public.referral_codes, public.referrals from anon, authenticated;
grant select, insert, update, delete on table public.referral_codes, public.referrals to service_role;
revoke all on function public.grant_pro_days(uuid, integer) from public, anon, authenticated;
revoke all on function public.claim_referral(uuid, text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.settle_referral_rewards(uuid, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.mark_referral_active(uuid, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.grant_pro_days(uuid, integer) to service_role;
grant execute on function public.claim_referral(uuid, text, text, integer, integer) to service_role;
grant execute on function public.settle_referral_rewards(uuid, integer, integer, integer) to service_role;
grant execute on function public.mark_referral_active(uuid, integer, integer, integer) to service_role;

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
