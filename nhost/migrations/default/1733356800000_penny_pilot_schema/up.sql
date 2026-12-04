-- Penny Pilot schema for Nhost Postgres 18. Auth users live in auth.users.
-- gen_random_uuid() is built into pg_catalog. Triggers use EXECUTE FUNCTION.
-- Values that contain hyphens are text plus a check, so Hasura can expose them
-- as strings. Postgres enum names cannot contain a hyphen in GraphQL.

create extension if not exists "pgcrypto";

create type public.plan_tier as enum ('free', 'plus', 'pro');
create type public.sync_provider as enum ('plaid');
-- sync_status, budget_style, goal_kind, and forecast_model are text checks below.
create type public.account_kind as enum ('checking', 'savings', 'credit', 'loan', 'investment', 'cash', 'other');
create type public.transaction_kind as enum ('income', 'expense', 'transfer');
create type public.category_kind as enum ('income', 'fixed', 'variable', 'savings', 'debt', 'transfer');
create type public.category_confidence as enum ('high', 'medium', 'low', 'none');
-- budget_style and goal_kind are text checks on their columns.
create type public.goal_status as enum ('active', 'paused', 'completed', 'archived');
-- forecast_model is a text check on forecast_snapshots.model.
create type public.forecast_visibility as enum ('friendly', 'advanced');
create type public.entitlement_source as enum ('free', 'subscription', 'promo', 'admin');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  email text,
  plan_tier public.plan_tier not null default 'free',
  onboarding_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.setup_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  budget_style text not null default 'guided-flexible' check (budget_style in ('guided-flexible', 'fifty-thirty-twenty', 'zero-based', 'envelopes')),
  selected_category_template_ids text[] not null default '{}',
  selected_goal_kinds text[] not null default '{}',
  guidance_tone text not null default 'balanced' check (guidance_tone in ('gentle', 'balanced', 'direct')),
  bank_sync_intent text not null default 'later' check (bank_sync_intent in ('now', 'later')),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.plaid_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id text not null,
  access_token_ciphertext text not null,
  institution_id text not null,
  institution_name text not null,
  status text not null default 'healthy' check (status in ('healthy', 'needs-reconnect', 'syncing', 'error')),
  cursor text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, plaid_item_id)
);

create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  provider public.sync_provider not null default 'plaid',
  provider_account_id text not null,
  name text not null,
  official_name text,
  mask text,
  kind public.account_kind not null default 'other',
  current_balance numeric(14,2),
  available_balance numeric(14,2),
  iso_currency_code text not null default 'USD',
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider_account_id)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  kind public.category_kind not null,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index categories_user_lower_name_idx on public.categories (user_id, lower(name));

create table public.subcategories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index subcategories_category_lower_name_idx on public.subcategories (category_id, lower(name));

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  account_id uuid not null references public.bank_accounts(id) on delete cascade,
  provider_transaction_id text,
  date date not null,
  merchant_name text not null,
  normalized_merchant text not null,
  original_description text not null,
  amount numeric(14,2) not null,
  kind public.transaction_kind not null,
  category_id uuid references public.categories(id) on delete set null,
  subcategory_id uuid references public.subcategories(id) on delete set null,
  category_confidence public.category_confidence not null default 'none',
  needs_review boolean not null default true,
  pending boolean not null default false,
  excluded_from_budget boolean not null default false,
  plaid_category jsonb not null default '[]',
  raw_provider_payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider_transaction_id)
);

create index transactions_user_date_idx on public.transactions (user_id, date desc);
create index transactions_user_review_idx on public.transactions (user_id, needs_review) where needs_review;
create index transactions_user_merchant_idx on public.transactions (user_id, normalized_merchant);

create table public.merchant_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  normalized_merchant text not null,
  category_id uuid not null references public.categories(id) on delete cascade,
  subcategory_id uuid references public.subcategories(id) on delete set null,
  confidence public.category_confidence not null default 'high',
  times_applied integer not null default 0,
  last_applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, normalized_merchant)
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  style text not null default 'guided-flexible' check (style in ('guided-flexible', 'fifty-thirty-twenty', 'zero-based', 'envelopes')),
  income_target numeric(14,2) not null default 0,
  savings_target numeric(14,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month)
);

create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  budget_id uuid not null references public.budgets(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  subcategory_id uuid references public.subcategories(id) on delete set null,
  kind public.category_kind not null check (kind in ('fixed', 'variable', 'savings', 'debt')),
  name text not null,
  planned_amount numeric(14,2) not null default 0,
  actual_amount numeric(14,2) not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('home', 'car', 'emergency-fund', 'vacation', 'wedding', 'moving', 'loan-payoff', 'credit-card-payoff', 'custom')),
  name text not null,
  target_amount numeric(14,2) not null,
  current_amount numeric(14,2) not null default 0,
  target_date date,
  monthly_contribution_target numeric(14,2),
  linked_account_id uuid references public.bank_accounts(id) on delete set null,
  status public.goal_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.forecast_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_type text not null check (subject_type in ('goal', 'category', 'budget')),
  subject_id uuid not null,
  model text not null check (model in ('simple-moving-average', 'ewma', 'random-walk-drift')),
  visibility public.forecast_visibility not null default 'friendly',
  projected_amount numeric(14,2) not null,
  projected_date date,
  error_score numeric(12,6),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.entitlements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  key text not null,
  active boolean not null default false,
  source public.entitlement_source not null default 'free',
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);


-- Consent audit trail. Clients may insert and read their own rows through Hasura.
-- They cannot update or delete. created_at is the database clock. version is a
-- Hasura column preset so the client cannot invent a consent version.


-- Consent tracking (Plaid remediation: "a process to obtain and track consent").
-- Every affirmative consent a signed-in user gives is appended here, versioned and
-- timestamped, so consent is auditable rather than assumed. Records are immutable
-- from the client: users may INSERT and SELECT their own rows, but not UPDATE or
-- DELETE them (rewriting history would defeat the purpose of an audit trail).
-- Rows are removed only when the owning profile is deleted (ON DELETE CASCADE),
-- which is the account-deletion path.

create type public.consent_type as enum ('privacy_terms', 'plaid_data_sharing');
create type public.consent_method as enum ('in_app_gate', 'plaid_link_prompt');

create table public.user_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  consent_type public.consent_type not null,
  version text not null,
  method public.consent_method not null,
  -- Kept for tamper-evidence / dispute resolution; never used for tracking.
  app_version text,
  created_at timestamptz not null default now()
);

create index user_consents_user_idx on public.user_consents (user_id, consent_type, created_at desc);


-- One JSON snapshot of the plan per user. updated_at is stamped by the trigger
-- below so a device clock cannot win a sync conflict.


-- Each user's plan, goals, categories and imports, saved to their account.
-- Until now these lived only in the phone's local storage, so a reinstall or a new
-- phone lost all of them. The app keeps one JSON snapshot per user, last write wins.
-- Bank transactions are not in here; they come from public.transactions.

create table public.user_app_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Cloud saves used to send updated_at from the phone. A fast clock could always
-- win the "newer copy" check. The database clock is the only stamp that counts.

create or replace function public.touch_user_app_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_app_state_touch on public.user_app_state;

create trigger user_app_state_touch
before insert or update on public.user_app_state
for each row
execute function public.touch_user_app_state();



-- Create the app profile when Nhost Auth inserts a user. plan_tier stays at the
-- column default; nothing in this trigger lets the user pick a paid tier.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    nullif(new.display_name, '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
after insert on auth.users
for each row
execute function public.handle_new_user();

