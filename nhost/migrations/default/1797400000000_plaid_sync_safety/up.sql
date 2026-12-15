-- Sync safety for Plaid Items, Item health from webhooks, and an AI call budget.
-- Additive only: new nullable or defaulted columns, one index, one new table.

-- One sync per Item at a time. A sync claims the Item by setting sync_started_at
-- and sync_lock_id only when no other sync holds it, or the claim is stale.
-- sync_base_cursor is the cursor a paginated pull started from. Plaid says to
-- restart from it on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION.
alter table public.plaid_items
  add column if not exists sync_started_at timestamptz,
  add column if not exists sync_lock_id uuid,
  add column if not exists sync_base_cursor text,
  add column if not exists last_error_code text,
  add column if not exists new_accounts_available boolean not null default false,
  add column if not exists webhook_url text;

-- Webhooks look Items up by Plaid's id alone.
create index if not exists plaid_items_plaid_item_id_idx on public.plaid_items (plaid_item_id);

-- Calls per user per time window, for functions that cost money per call.
-- Only the admin role (Functions) reads or writes it.
create table if not exists public.function_rate_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  calls integer not null default 0,
  primary key (user_id, bucket, window_start)
);
