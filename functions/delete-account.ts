import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import { removePlaidItem } from './_shared/plaid';

export default async function deleteAccount(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const items = await adminGraphql<{
      plaid_items: { access_token_ciphertext: string; institution_name: string | null }[];
    }>(
      `query Items($userId: uuid!) {
        plaid_items(where: {user_id: {_eq: $userId}}) { access_token_ciphertext institution_name }
      }`,
      { userId: user.id }
    );
    for (const item of items.plaid_items) {
      try {
        await removePlaidItem(item.access_token_ciphertext);
      } catch (error) {
        console.error('Plaid item revoke failed during account deletion', error);
        throw new HttpError(
          500,
          `Could not disconnect ${item.institution_name ?? 'one of your banks'} just now, so nothing was deleted. Try again in a minute.`,
          true
        );
      }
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
