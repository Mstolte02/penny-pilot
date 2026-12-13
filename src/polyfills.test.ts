import { Platform } from 'react-native';

import { installNativeWebPolyfills, type WebPolyfillScope } from '@/polyfills';

// jest-expo has no native ExpoCrypto module. This mock keeps the same contract
// expo-crypto documents (fill the view, return an ArrayBuffer SHA-256) using Node's
// Web Crypto, so the assertions below check our shim rather than a native hash.
jest.mock('expo-crypto', () => {
  // Jest hoists this factory above imports, so the Node Web Crypto stand-in has to be required here.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { webcrypto } = require('node:crypto') as typeof import('node:crypto');
  return {
    CryptoDigestAlgorithm: {
      SHA1: 'SHA-1',
      SHA256: 'SHA-256',
      SHA384: 'SHA-384',
      SHA512: 'SHA-512',
    },
    getRandomValues(typedArray: ArrayBufferView) {
      webcrypto.getRandomValues(typedArray as never);
      return typedArray;
    },
    randomUUID() {
      return webcrypto.randomUUID();
    },
    digest(algorithm: string, data: BufferSource) {
      if (algorithm !== 'SHA-256') {
        return Promise.reject(new Error(`unexpected algorithm ${algorithm}`));
      }
      return webcrypto.subtle.digest('SHA-256', data as unknown as NodeJS.BufferSource);
    },
  };
});

// RFC 7636 appendix B, the S256 vector @nhost/nhost-js generatePKCEPair has to match.
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function withOs<T>(os: string, run: () => T): T {
  const previous = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  try {
    return run();
  } finally {
    Object.defineProperty(Platform, 'OS', { value: previous, configurable: true });
  }
}

function hermesScope(): WebPolyfillScope {
  return withOs('ios', () => {
    const scope: WebPolyfillScope = {};
    installNativeWebPolyfills(scope);
    return scope;
  });
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Same steps as @nhost/nhost-js/dist/src/auth/pkce.js: SHA-256, then base64url via btoa.
async function nhostCodeChallenge(scope: WebPolyfillScope, verifier: string) {
  const crypto = scope.crypto;
  const encode = scope.TextEncoder;
  const btoa = scope.btoa;
  if (!crypto?.subtle || !encode || !btoa) throw new Error('polyfill did not install');
  const hash = await crypto.subtle.digest('SHA-256', new encode().encode(verifier));
  const bytes = new Uint8Array(hash);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('Hermes web polyfills', () => {
  test('getRandomValues fills the typed array it was given', () => {
    const scope = hermesScope();
    const bytes = new Uint8Array(32);
    bytes.fill(0);
    const returned = scope.crypto?.getRandomValues(bytes);
    expect(returned).toBe(bytes);
    expect(bytes.some((byte) => byte !== 0)).toBe(true);
    expect(() => scope.crypto?.getRandomValues(new Float32Array(4))).toThrow(TypeError);
    expect(() => scope.crypto?.getRandomValues(new Uint8Array(65537))).toThrow(/65536/);
    expect(scope.crypto?.randomUUID()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  test('subtle.digest returns the SHA-256 of abc as an ArrayBuffer', async () => {
    const scope = hermesScope();
    const digest = await scope.crypto?.subtle.digest('SHA-256', new TextEncoder().encode('abc'));
    expect(digest).toBeInstanceOf(ArrayBuffer);
    expect(ArrayBuffer.isView(digest)).toBe(false);
    expect(hex(new Uint8Array(digest as ArrayBuffer))).toBe(ABC_SHA256);
    const fromObject = await scope.crypto?.subtle.digest(
      { name: 'sha-256' },
      new TextEncoder().encode('abc'),
    );
    expect(hex(new Uint8Array(fromObject as ArrayBuffer))).toBe(ABC_SHA256);
    await expect(scope.crypto?.subtle.digest('SHA-1', new Uint8Array())).rejects.toThrow(/SHA-1/);
  });

  test('S256 PKCE challenge matches the RFC 7636 base64url vector', async () => {
    const scope = hermesScope();
    await expect(nhostCodeChallenge(scope, RFC_VERIFIER)).resolves.toBe(RFC_CHALLENGE);
  });

  test('the Nhost PKCE helper accepts the shim in place of global crypto', async () => {
    const scope = hermesScope();
    const previous = globalThis.crypto;
    globalThis.crypto = scope.crypto as Crypto;
    try {
      // The published SDK is ESM-first; Jest loads the require export without vm modules.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { generateCodeChallenge } = require('@nhost/nhost-js/auth') as typeof import('@nhost/nhost-js/auth');
      await expect(generateCodeChallenge(RFC_VERIFIER)).resolves.toBe(RFC_CHALLENGE);
    } finally {
      globalThis.crypto = previous;
    }
  });

  test('TextEncoder, TextDecoder, atob, and btoa round-trip a JWT-style name', () => {
    const scope = hermesScope();
    const name = 'José';
    const encoded = new scope.TextEncoder!().encode(name);
    expect(new scope.TextDecoder!().decode(encoded)).toBe(name);
    let binary = '';
    for (const byte of encoded) binary += String.fromCharCode(byte);
    expect(scope.atob?.(scope.btoa?.(binary) ?? '')).toBe(binary);
  });

  test('leaves an existing Web Crypto implementation untouched', () => {
    const digest = jest.fn();
    const getRandomValues = jest.fn();
    const randomUUID = jest.fn();
    const crypto = { getRandomValues, randomUUID, subtle: { digest } } as unknown as Crypto;
    const TextEncoderStub = jest.fn();
    const TextDecoderStub = jest.fn();
    const atob = jest.fn();
    const btoa = jest.fn();
    const scope = {
      crypto,
      TextEncoder: TextEncoderStub,
      TextDecoder: TextDecoderStub,
      atob,
      btoa,
    } as unknown as WebPolyfillScope;

    withOs('ios', () => installNativeWebPolyfills(scope));

    expect(scope.crypto).toBe(crypto);
    expect(scope.crypto?.subtle.digest).toBe(digest);
    expect(scope.TextEncoder).toBe(TextEncoderStub);
    expect(scope.TextDecoder).toBe(TextDecoderStub);
    expect(scope.atob).toBe(atob);
    expect(scope.btoa).toBe(btoa);
  });

  test('does not install a crypto shim on web, where it would recurse', () => {
    const scope: WebPolyfillScope = {};
    withOs('web', () => installNativeWebPolyfills(scope));
    expect(scope.crypto).toBeUndefined();
    expect(typeof scope.TextEncoder).toBe('function');
    expect(typeof scope.btoa).toBe('function');
    expect(typeof scope.atob).toBe('function');
    expect(typeof scope.TextDecoder).toBe('function');
  });
});
