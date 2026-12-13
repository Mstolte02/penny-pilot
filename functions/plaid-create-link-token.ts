import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import { decryptAccessToken, newItemTransactionFields, plaidFetch, webhookField } from './_shared/plaid';

export default async function plaidCreateLinkToken(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const body = (req.body ?? {}) as { itemId?: string | null; platform?: string };
    const itemId = typeof body.itemId === 'string' ? body.itemId : null;
    const platform = body.platform === 'android' ? 'android' : 'ios';
    const products = (process.env.PLAID_PRODUCTS ?? 'transactions').split(',');
    const countryCodes = (process.env.PLAID_COUNTRY_CODES ?? 'US').split(',');
    const redirectUri = process.env.PLAID_REDIRECT_URI;
    const androidPackageName = process.env.PLAID_ANDROID_PACKAGE_NAME ?? 'com.pennypilot.finance';

    let accessToken: string | null = null;
    if (itemId) {
      const data = await adminGraphql<{
        plaid_items: { access_token_ciphertext: string }[];
      }>(
        `query Item($id: uuid!, $userId: uuid!) {
          plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}, limit: 1) {
            access_token_ciphertext
          }
        }`,
        { id: itemId, userId: user.id }
      );
      const item = data.plaid_items[0];
      if (!item) throw new HttpError(404, 'That bank connection was not found.');
      accessToken = await decryptAccessToken(item.access_token_ciphertext);
    }

    const oauthReturn =
      platform === 'android'
        ? { android_package_name: androidPackageName }
        : redirectUri
          ? { redirect_uri: redirectUri }
          : {};

    const created = await plaidFetch<{ link_token: string; expiration: string; request_id: string }>(
      '/link/token/create',
      {
        client_name: 'Penny Pilot',
        language: 'en',
        country_codes: countryCodes,
        user: { client_user_id: user.id, email_address: user.email },
        ...(accessToken ? { access_token: accessToken } : newItemTransactionFields(products)),
        ...webhookField(process.env.PLAID_WEBHOOK_URL),
        ...oauthReturn,
      }
    );
    json(res, { linkToken: created.link_token, expiration: created.expiration, requestId: created.request_id });
  } catch (error) {
    fail(res, error, 'Could not create Plaid Link token.');
  }
}
