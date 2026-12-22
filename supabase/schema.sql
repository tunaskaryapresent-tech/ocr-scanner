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
  plan text not null check (plan in ('monthly', 'yearly')),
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
