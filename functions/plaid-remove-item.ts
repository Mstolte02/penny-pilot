import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import { removePlaidItem } from './_shared/plaid';

export default async function plaidRemoveItem(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const itemId = (req.body as { itemId?: unknown } | undefined)?.itemId;
    if (!itemId || typeof itemId !== 'string') throw new HttpError(400, 'Missing bank connection id.');
    const data = await adminGraphql<{ plaid_items: { id: string; access_token_ciphertext: string }[] }>(
      `query Item($id: uuid!, $userId: uuid!) {
        plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}, limit: 1) { id access_token_ciphertext }
      }`,
      { id: itemId, userId: user.id }
    );
    const item = data.plaid_items[0];
    if (!item) throw new HttpError(404, 'That bank connection was not found.');
    await removePlaidItem(item.access_token_ciphertext);
    await adminGraphql(
      `mutation Drop($id: uuid!, $userId: uuid!) {
        delete_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}) { affected_rows }
      }`,
      { id: item.id, userId: user.id }
    );
    json(res, { removed: true });
  } catch (error) {
    fail(res, error, 'Could not disconnect that bank.');
  }
}
