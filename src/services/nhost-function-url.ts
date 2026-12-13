/**
 * Nhost function URLs.
 *
 * `@nhost/nhost-js` 4.10.0 builds the functions base as
 * `https://<subdomain>.functions.<region>.nhost.run/v1` and joins the path by
 * concatenation (`${baseURL}${path}`). The path must start with `/`.
 * `plaid-create-link-token` with no slash requests
 * `.../v1plaid-create-link-token`, and Nhost's nginx answers with an HTML 404.
 */

export const NHOST_FUNCTIONS = {
  createLinkToken: 'plaid-create-link-token',
  exchangePublicToken: 'plaid-exchange-public-token',
  syncTransactions: 'plaid-sync-transactions',
  removeItem: 'plaid-remove-item',
  deleteAccount: 'delete-account',
  categorizeMerchants: 'categorize-merchants',
} as const;

export type NhostFunctionName = (typeof NHOST_FUNCTIONS)[keyof typeof NHOST_FUNCTIONS];

/** Base the SDK stores on `functions.baseURL`. No trailing slash. */
export function nhostFunctionsBaseUrl(subdomain: string, region: string) {
  const host = subdomain.trim();
  const place = region.trim();
  if (!host || !place) {
    throw new Error('Nhost subdomain and region are required to call a function.');
  }
  return `https://${host}.functions.${place}.nhost.run/v1`;
}

/**
 * Path passed to `functions.post`. A bare function name gets the leading slash
 * the SDK does not insert itself.
 */
export function nhostFunctionPath(name: string) {
  const trimmed = name.trim().replace(/^\/+/, '');
  if (!trimmed) throw new Error('Missing Nhost function name.');
  return `/${trimmed}`;
}

/** Full URL the app requests: the SDK base plus the slash-prefixed path. */
export function nhostFunctionUrl(subdomain: string, region: string, name: string) {
  return `${nhostFunctionsBaseUrl(subdomain, region)}${nhostFunctionPath(name)}`;
}
