drop table if exists public.function_rate_limits;
drop index if exists public.plaid_items_plaid_item_id_idx;
alter table public.plaid_items
  drop column if exists webhook_url,
  drop column if exists new_accounts_available,
  drop column if exists last_error_code,
  drop column if exists sync_base_cursor,
  drop column if exists sync_lock_id,
  drop column if exists sync_started_at;
