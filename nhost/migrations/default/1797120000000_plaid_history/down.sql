alter table public.plaid_items
  drop column if exists recurring_streams,
  drop column if exists days_requested,
  drop column if exists transactions_update_status;
