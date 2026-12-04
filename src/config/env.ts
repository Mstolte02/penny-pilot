export type DataSource = 'mock' | 'nhost';

const rawSource = process.env.EXPO_PUBLIC_DATA_SOURCE ?? 'mock';

export const env = {
  dataSource: (rawSource === 'nhost' ? 'nhost' : 'mock') as DataSource,
  nhostSubdomain: process.env.EXPO_PUBLIC_NHOST_SUBDOMAIN ?? '',
  nhostRegion: process.env.EXPO_PUBLIC_NHOST_REGION ?? '',
};

export function assertNhostEnv() {
  if (!env.nhostSubdomain || !env.nhostRegion) {
    throw new Error(
      'Missing EXPO_PUBLIC_NHOST_SUBDOMAIN or EXPO_PUBLIC_NHOST_REGION. Copy .env.example to .env and fill in your Nhost project.'
    );
  }
}
