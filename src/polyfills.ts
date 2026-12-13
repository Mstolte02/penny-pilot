import {
  CryptoDigestAlgorithm,
  digest as expoDigest,
  getRandomValues as expoGetRandomValues,
  randomUUID as expoRandomUUID,
} from 'expo-crypto';
import { Platform } from 'react-native';
// Replaces native URL / URLSearchParams when they can't read an app-scheme callback.
// The package skips web, so the browser implementation stays in place.
import 'react-native-url-polyfill/auto';

/**
 * Globals the Nhost Apple/Google sign-in path expects.
 *
 * `@nhost/nhost-js` `generatePKCEPair` calls `crypto.getRandomValues`, `btoa`,
 * `TextEncoder`, and `crypto.subtle.digest('SHA-256')`. After the token exchange,
 * session decoding calls `atob` and `TextDecoder`. Hermes (Expo SDK 56) has no
 * `crypto` at all — that is the `Property "crypto" doesn't exist` error — and
 * `TextDecoder` is not guaranteed until a later SDK. Browsers already have these.
 * Install a piece only when it is missing, and never replace Web Crypto on web:
 * expo-crypto's web build calls `crypto.subtle`, so a shim there would recurse.
 */
export type WebPolyfillScope = {
  crypto?: Crypto;
  TextEncoder?: typeof TextEncoder;
  TextDecoder?: typeof TextDecoder;
  atob?: (data: string) => string;
  btoa?: (data: string) => string;
};

const WEB_CRYPTO_QUOTA_BYTES = 65536;

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function installNativeWebPolyfills(scope: WebPolyfillScope = globalThis): void {
  installTextEncoding(scope);
  installBase64(scope);
  installCrypto(scope);
}

function installCrypto(scope: WebPolyfillScope) {
  const current = scope.crypto;
  // On web, leave a missing or partial crypto alone. The web expo-crypto
  // implementation delegates to global `crypto.subtle` and would call back into this shim.
  if (Platform.OS === 'web' || hasWebCrypto(current)) return;

  scope.crypto = {
    getRandomValues: current?.getRandomValues ?? getRandomValues,
    randomUUID: current?.randomUUID ?? randomUUID,
    subtle: {
      digest: current?.subtle?.digest ?? digest,
    },
  } as Crypto;
}

function hasWebCrypto(crypto: Crypto | undefined): boolean {
  return Boolean(
    crypto &&
      typeof crypto.getRandomValues === 'function' &&
      typeof crypto.randomUUID === 'function' &&
      crypto.subtle &&
      typeof crypto.subtle.digest === 'function',
  );
}

function getRandomValues<T extends ArrayBufferView>(typedArray: T): T {
  if (!isIntegerTypedArray(typedArray)) {
    throw new TypeError('Expected an integer TypedArray');
  }
  if (typedArray.byteLength > WEB_CRYPTO_QUOTA_BYTES) {
    const error = new Error('The ArrayBufferView byte length exceeds 65536');
    error.name = 'QuotaExceededError';
    throw error;
  }
  expoGetRandomValues(typedArray as unknown as Parameters<typeof expoGetRandomValues>[0]);
  return typedArray;
}

function randomUUID(): ReturnType<Crypto['randomUUID']> {
  return expoRandomUUID() as ReturnType<Crypto['randomUUID']>;
}

async function digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> {
  if (!isSha256(algorithm)) {
    const name = typeof algorithm === 'string' ? algorithm : algorithm?.name;
    throw new Error(`crypto.subtle.digest: unsupported algorithm ${name || '(missing)'}`);
  }
  const hashed = await expoDigest(CryptoDigestAlgorithm.SHA256, bytesOf(data) as BufferSource);
  return exactArrayBuffer(hashed);
}

function isSha256(algorithm: AlgorithmIdentifier): boolean {
  const name = typeof algorithm === 'string' ? algorithm : algorithm?.name;
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('crypto.subtle.digest: expected an algorithm name');
  }
  return name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === 'SHA256';
}

function isIntegerTypedArray(value: ArrayBufferView): boolean {
  return (
    value instanceof Int8Array ||
    value instanceof Uint8Array ||
    value instanceof Uint8ClampedArray ||
    value instanceof Int16Array ||
    value instanceof Uint16Array ||
    value instanceof Int32Array ||
    value instanceof Uint32Array ||
    value instanceof BigInt64Array ||
    value instanceof BigUint64Array
  );
}

function bytesOf(data: BufferSource): Uint8Array {
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return copy;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(new Uint8Array(data));
  return copy;
}

function exactArrayBuffer(hashed: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (hashed instanceof ArrayBuffer) return hashed;
  const copy = new Uint8Array(hashed.byteLength);
  copy.set(new Uint8Array(hashed.buffer, hashed.byteOffset, hashed.byteLength));
  return copy.buffer;
}

function installTextEncoding(scope: WebPolyfillScope) {
  if (typeof scope.TextEncoder !== 'function') {
    scope.TextEncoder = HermesTextEncoder as unknown as typeof TextEncoder;
  }
  if (typeof scope.TextDecoder !== 'function') {
    scope.TextDecoder = HermesTextDecoder as unknown as typeof TextDecoder;
  }
}

class HermesTextEncoder {
  readonly encoding = 'utf-8';

  encode(input = ''): Uint8Array {
    return utf8Encode(String(input));
  }
}

class HermesTextDecoder {
  readonly encoding = 'utf-8';

  constructor(label = 'utf-8') {
    const normalized = label.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalized !== 'utf8' && normalized !== 'unicode11utf8') {
      throw new RangeError(`TextDecoder: unsupported encoding ${label}`);
    }
  }

  decode(input?: BufferSource): string {
    if (input == null) return '';
    return utf8Decode(bytesOf(input));
  }
}

function utf8Encode(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < input.length; index += 1) {
    let code = input.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < input.length) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        index += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; ) {
    const first = bytes[index];
    if (first < 0x80) {
      out += String.fromCharCode(first);
      index += 1;
      continue;
    }

    let count = 0;
    let code = 0;
    if (first >= 0xc2 && first < 0xe0) {
      count = 2;
      code = first & 0x1f;
    } else if (first >= 0xe0 && first < 0xf0) {
      count = 3;
      code = first & 0x0f;
    } else if (first >= 0xf0 && first < 0xf5) {
      count = 4;
      code = first & 0x07;
    } else {
      out += '\uFFFD';
      index += 1;
      continue;
    }

    if (index + count > bytes.length) {
      out += '\uFFFD';
      break;
    }

    let valid = true;
    for (let offset = 1; offset < count; offset += 1) {
      const next = bytes[index + offset];
      if ((next & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      code = (code << 6) | (next & 0x3f);
    }
    if (!valid || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      out += '\uFFFD';
      index += 1;
      continue;
    }
    if (code < 0x10000) {
      out += String.fromCharCode(code);
    } else {
      const shifted = code - 0x10000;
      out += String.fromCharCode(0xd800 + (shifted >> 10), 0xdc00 + (shifted & 0x3ff));
    }
    index += count;
  }
  return out;
}

function installBase64(scope: WebPolyfillScope) {
  if (typeof scope.btoa !== 'function') scope.btoa = btoaPolyfill;
  if (typeof scope.atob !== 'function') scope.atob = atobPolyfill;
}

function btoaPolyfill(data: string): string {
  const input = String(data);
  let out = '';
  for (let index = 0; index < input.length; index += 3) {
    const first = input.charCodeAt(index);
    const second = index + 1 < input.length ? input.charCodeAt(index + 1) : -1;
    const third = index + 2 < input.length ? input.charCodeAt(index + 2) : -1;
    if (first > 0xff || second > 0xff || third > 0xff) {
      throw invalidCharacter('btoa: the string contains characters outside of Latin1');
    }
    const packed = (first << 16) | ((second < 0 ? 0 : second) << 8) | (third < 0 ? 0 : third);
    out += BASE64_ALPHABET[(packed >> 18) & 63];
    out += BASE64_ALPHABET[(packed >> 12) & 63];
    out += second < 0 ? '=' : BASE64_ALPHABET[(packed >> 6) & 63];
    out += third < 0 ? '=' : BASE64_ALPHABET[packed & 63];
  }
  return out;
}

function atobPolyfill(data: string): string {
  const cleaned = String(data).replace(/[\t\n\f\r ]/g, '');
  if (cleaned.length % 4 === 1) {
    throw invalidCharacter('atob: the string to be decoded is not correctly encoded');
  }
  let out = '';
  for (let index = 0; index < cleaned.length; index += 4) {
    const first = base64Value(cleaned[index]);
    const second = base64Value(cleaned[index + 1]);
    const thirdChar = cleaned[index + 2];
    const fourthChar = cleaned[index + 3];
    const third = thirdChar === '=' || thirdChar === undefined ? -1 : base64Value(thirdChar);
    const fourth = fourthChar === '=' || fourthChar === undefined ? -1 : base64Value(fourthChar);
    if (first < 0 || second < 0 || third === -2 || fourth === -2) {
      throw invalidCharacter('atob: the string to be decoded is not correctly encoded');
    }
    const packed = (first << 18) | (second << 12) | ((third < 0 ? 0 : third) << 6) | (fourth < 0 ? 0 : fourth);
    out += String.fromCharCode((packed >> 16) & 255);
    if (third >= 0) out += String.fromCharCode((packed >> 8) & 255);
    if (fourth >= 0) out += String.fromCharCode(packed & 255);
  }
  return out;
}

function base64Value(character: string | undefined): number {
  if (!character || character === '=') return -2;
  const value = BASE64_ALPHABET.indexOf(character);
  return value === -1 ? -2 : value;
}

function invalidCharacter(message: string) {
  const error = new Error(message);
  error.name = 'InvalidCharacterError';
  return error;
}

installNativeWebPolyfills();
