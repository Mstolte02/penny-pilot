import { createClient, type NhostClient } from '@nhost/nhost-js';
import type { SessionStorageBackend, StoredSession } from '@nhost/nhost-js/session';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { assertNhostEnv, env } from '@/config/env';

const SESSION_KEY = 'nhostSession';
const VERIFIER_KEY = 'nhost_pkce_verifier';

type Listener = (userId: string | null) => void;
const listeners = new Set<Listener>();

function userIdFrom(session: StoredSession | null) {
  return session?.decodedToken?.sub ?? null;
}

let memory: string | null =
  Platform.OS === 'web' ? (globalThis.localStorage?.getItem(SESSION_KEY) ?? null) : null;

function readMemory(): StoredSession | null {
  if (!memory) return null;
  try {
    return JSON.parse(memory) as StoredSession;
  } catch {
    memory = null;
    return null;
  }
}

function notify() {
  const userId = userIdFrom(readMemory());
  for (const listener of listeners) listener(userId);
}

const sessionBackend: SessionStorageBackend = {
  get: readMemory,
  set(value) {
    memory = JSON.stringify(value);
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(SESSION_KEY, memory);
    else SecureStore.setItemAsync(SESSION_KEY, memory).catch(() => undefined);
    notify();
  },
  remove() {
    memory = null;
    if (Platform.OS === 'web') globalThis.localStorage?.removeItem(SESSION_KEY);
    else SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
    notify();
  },
};

export async function hydrateNhostSession() {
  if (Platform.OS === 'web' || !env.nhostSubdomain) return;
  memory = await SecureStore.getItemAsync(SESSION_KEY);
}

export function onNhostUser(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentNhostUserId() {
  return userIdFrom(readMemory());
}

export async function savePkceVerifier(verifier: string) {
  if (Platform.OS === 'web') {
    globalThis.sessionStorage?.setItem(VERIFIER_KEY, verifier);
    return;
  }
  await SecureStore.setItemAsync(VERIFIER_KEY, verifier);
}

export async function takePkceVerifier() {
  if (Platform.OS === 'web') {
    const value = globalThis.sessionStorage?.getItem(VERIFIER_KEY) ?? null;
    globalThis.sessionStorage?.removeItem(VERIFIER_KEY);
    return value;
  }
  const value = await SecureStore.getItemAsync(VERIFIER_KEY);
  if (value) await SecureStore.deleteItemAsync(VERIFIER_KEY);
  return value;
}

function createPennyNhostClient(): NhostClient {
  assertNhostEnv();
  return createClient({
    subdomain: env.nhostSubdomain,
    region: env.nhostRegion,
    storage: sessionBackend,
  });
}

export const nhost = env.dataSource === 'nhost' ? createPennyNhostClient() : null;

export function requireNhost() {
  if (!nhost) {
    throw new Error('Nhost was requested while EXPO_PUBLIC_DATA_SOURCE is not "nhost".');
  }
  return nhost;
}

export async function graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const client = requireNhost();
  const response = await client.graphql.request<T>({ query, variables });
  const errors = response.body.errors;
  if (errors?.length) {
    throw new Error(errors.map((error) => error.message).join('; '));
  }
  if (!response.body.data) throw new Error('Empty response from Nhost.');
  return response.body.data;
}
