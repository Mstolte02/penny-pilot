-- History window and recurring streams for a Plaid Item.
-- transactions_update_status is Plaid's own readiness flag (NOT_READY,
-- INITIAL_UPDATE_COMPLETE, HISTORICAL_UPDATE_COMPLETE). days_requested is the
-- window asked for when the Item was created; Plaid will not change it later.
-- recurring_streams is { fetchedAt, streams } from /transactions/recurring/get.

alter table public.plaid_items
  add column if not exists transactions_update_status text,
  add column if not exists days_requested integer,
  add column if not exists recurring_streams jsonb not null default '{"streams":[]}'::jsonb;
