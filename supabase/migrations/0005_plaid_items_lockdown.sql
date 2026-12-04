-- Plaid access tokens are readable and writable by the signed-in user today, because
-- plaid_items is "for all" under RLS and the table grant includes every column.
-- Edge Functions now read and write the token with the service role, after checking
-- the caller owns the row. The app can still see connection status.

revoke all on table public.plaid_items from anon, authenticated;

grant select (
  id,
  user_id,
  institution_id,
  institution_name,
  status,
  last_synced_at,
  created_at,
  updated_at
) on table public.plaid_items to authenticated;

-- No insert, update, or delete for authenticated or anon. Deleting a row without
-- calling Plaid /item/remove would drop the only copy of a live bank token.
-- access_token_ciphertext, cursor, and plaid_item_id stay on the service role.
