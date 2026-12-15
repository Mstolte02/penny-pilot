#!/usr/bin/env node
/**
 * Generates a Sign in with Apple client secret (an ES256-signed JWT) from an
 * Apple .p8 key. Zero dependencies. Node >= 18 only.
 *
 * Nhost does not need the output of this script. Nhost Auth reads the .p8 key
 * itself. In nhost/nhost.toml, [auth.method.oauth.apple] reads these Nhost
 * secrets (Settings -> Secrets in the Nhost dashboard):
 *   APPLE_CLIENT_ID    Apple Services ID, for example com.pennypilot.finance.web
 *   APPLE_TEAM_ID      10-character Apple Team ID
 *   APPLE_KEY_ID       Sign in with Apple key ID
 *   APPLE_PRIVATE_KEY  contents of the .p8 key, with the BEGIN and END lines
 * See docs/nhost-setup.md, step 3.
 *
 * Use this script only to test a key, or for a provider that asks for a
 * ready-made client secret.
 * TODO(owner): confirm that Apple sign-in on Nhost keeps working after
 * 6 months with no new secret, then delete this script if nothing uses it.
 *
 * Usage:
 *   node scripts/generate-apple-client-secret.mjs \
 *     --key ./AuthKey_ABC123DEFG.p8 \
 *     --key-id ABC123DEFG \
 *     --team-id YOURTEAMID \
 *     --services-id com.pennypilot.finance.web
 *
 * Apple caps the secret's lifetime at 6 months. This script uses the maximum.
 * A secret made by this script stops working on the date it prints.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1 || !process.argv[index + 1]) {
    console.error(`Missing --${name}. Run with --help for usage.`);
    process.exit(1);
  }
  return process.argv[index + 1];
}

if (process.argv.includes('--help')) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
  process.exit(0);
}

const keyPath = arg('key');
const keyId = arg('key-id');
const teamId = arg('team-id');
const servicesId = arg('services-id');

const base64url = (input) =>
  Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

const now = Math.floor(Date.now() / 1000);
const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
const payload = base64url(
  JSON.stringify({
    iss: teamId,
    iat: now,
    exp: now + 60 * 60 * 24 * 180, // 180 days — Apple's maximum allowed lifetime
    aud: 'https://appleid.apple.com',
    sub: servicesId,
  })
);

const signingInput = `${header}.${payload}`;
const privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
// JWT ES256 requires the raw 64-byte (r||s) signature form, not ASN.1/DER.
const signature = sign('sha256', Buffer.from(signingInput), {
  key: privateKey,
  dsaEncoding: 'ieee-p1363',
});

const expiresOn = new Date((now + 60 * 60 * 24 * 180) * 1000).toISOString().slice(0, 10);
console.log(`${signingInput}.${base64url(signature)}`);
console.error(`\n(secret expires ${expiresOn} — set a reminder to regenerate it before then)`);
