import { NHOST_FUNCTIONS, nhostFunctionPath, nhostFunctionUrl } from '@/services/nhost-function-url';

const SUBDOMAIN = 'hmkyetqzfjnivqsakqfh';
const REGION = 'us-east-1';

describe('Nhost function URLs', () => {
  test('link token and public-token exchange use /v1/<name>', () => {
    expect(nhostFunctionUrl(SUBDOMAIN, REGION, NHOST_FUNCTIONS.createLinkToken)).toBe(
      'https://hmkyetqzfjnivqsakqfh.functions.us-east-1.nhost.run/v1/plaid-create-link-token'
    );
    expect(nhostFunctionUrl(SUBDOMAIN, REGION, NHOST_FUNCTIONS.exchangePublicToken)).toBe(
      'https://hmkyetqzfjnivqsakqfh.functions.us-east-1.nhost.run/v1/plaid-exchange-public-token'
    );
  });

  test('a bare function name still gets the slash the SDK does not insert', () => {
    expect(nhostFunctionPath('plaid-create-link-token')).toBe('/plaid-create-link-token');
    expect(nhostFunctionPath('/plaid-create-link-token')).toBe('/plaid-create-link-token');
    const url = nhostFunctionUrl(SUBDOMAIN, REGION, 'plaid-create-link-token');
    expect(url).toBe(
      'https://hmkyetqzfjnivqsakqfh.functions.us-east-1.nhost.run/v1/plaid-create-link-token'
    );
    expect(url).not.toContain('/v1plaid-create-link-token');
  });

  test('every deployed function keeps a /v1/ path', () => {
    for (const name of Object.values(NHOST_FUNCTIONS)) {
      expect(nhostFunctionUrl(SUBDOMAIN, REGION, name)).toBe(
        `https://hmkyetqzfjnivqsakqfh.functions.us-east-1.nhost.run/v1/${name}`
      );
    }
  });
});
