import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import { disconnectAllItems, type StoredItem } from './_shared/disconnect';

/**
 * Closes every bank link at Plaid, then deletes the account. Safe to run again:
 * each bank's row is deleted as soon as Plaid confirms it is closed, and a bank
 * Plaid no longer knows counts as closed. The account is deleted only when no
 * bank is left open, so nothing keeps billing after the person is gone.
 */
export default async function deleteAccount(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const items = await adminGraphql<{ plaid_items: StoredItem[] }>(
      `query Items($userId: uuid!) {
        plaid_items(where: {user_id: {_eq: $userId}}) { id access_token_ciphertext institution_name }
      }`,
      { userId: user.id }
    );
    const result = await disconnectAllItems(user.id, items.plaid_items);
    if (result.failed.length > 0) {
      const closed =
        result.removed.length > 0 ? `Disconnected ${result.removed.join(', ')}. ` : '';
      throw new HttpError(
        502,
        `${closed}Could not disconnect ${result.failed.join(', ')} just now, so your account is still here. Try again in a minute.`,
        true
      );
    }

    const deleted = await adminGraphql<{ deleteUser: { id: string } | null }>(
      `mutation DeleteUser($id: uuid!) { deleteUser(id: $id) { id } }`,
      { id: user.id }
    );
    if (!deleted.deleteUser) throw new HttpError(500, 'Could not delete your account.');
    json(res, { deleted: true });
  } catch (error) {
    fail(res, error, 'Could not delete your account.');
  }
}
