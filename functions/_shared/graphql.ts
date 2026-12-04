export async function adminGraphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const secret = process.env.NHOST_ADMIN_SECRET;
  if (!secret) throw new Error('NHOST_ADMIN_SECRET is not configured.');
  const raw = (process.env.NHOST_GRAPHQL_URL ?? '').replace(/\/$/, '');
  if (!raw) throw new Error('NHOST_GRAPHQL_URL is not configured.');
  const url = raw.endsWith('/v1') ? raw : `${raw}/v1`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': secret,
    },
    body: JSON.stringify({ query, variables }),
  });
  const payload = (await response.json()) as { data?: T; errors?: { message: string }[] };
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message).join('; '));
  }
  if (!payload.data) throw new Error('Empty admin GraphQL response.');
  return payload.data;
}
