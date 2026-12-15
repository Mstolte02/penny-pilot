import { adminGraphql } from './graphql';
import { HttpError } from './http';

export type RateLimit = { bucket: string; hourly: number; daily: number };

/**
 * AI sorting. Batch review sends 12 merchants per call, 4 calls at a time, so a
 * first review of 2,000 merchants is about 170 calls. These numbers leave room for
 * that and still stop a runaway loop or a stolen session from running up the bill.
 */
export const CATEGORIZE_LIMIT: RateLimit = { bucket: 'categorize', hourly: 400, daily: 1500 };

export function windowStarts(now: Date) {
  const hour = new Date(now);
  hour.setUTCMinutes(0, 0, 0);
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return { hour: hour.toISOString(), day: day.toISOString() };
}

export function overLimit(limit: RateLimit, hourCalls: number, dayCalls: number) {
  return hourCalls > limit.hourly || dayCalls > limit.daily;
}

/**
 * Counts this call and refuses it with a 429 when the person is over either limit.
 * One mutation, so Hasura runs it as one transaction: create the window rows if
 * needed, add one to each, and drop windows older than two days.
 */
export async function takeRateLimit(userId: string, limit: RateLimit, now = new Date()) {
  const { hour, day } = windowStarts(now);
  const hourBucket = `${limit.bucket}:hour`;
  const dayBucket = `${limit.bucket}:day`;
  const data = await adminGraphql<{
    hour: { calls: number } | null;
    day: { calls: number } | null;
  }>(
    `mutation Count($rows: [function_rate_limits_insert_input!]!, $userId: uuid!, $hourBucket: String!, $dayBucket: String!, $hour: timestamptz!, $day: timestamptz!, $old: timestamptz!) {
      delete_function_rate_limits(where: {user_id: {_eq: $userId}, window_start: {_lt: $old}}) { affected_rows }
      insert_function_rate_limits(
        objects: $rows
        on_conflict: {constraint: function_rate_limits_pkey, update_columns: []}
      ) { affected_rows }
      hour: update_function_rate_limits_by_pk(
        pk_columns: {user_id: $userId, bucket: $hourBucket, window_start: $hour}
        _inc: {calls: 1}
      ) { calls }
      day: update_function_rate_limits_by_pk(
        pk_columns: {user_id: $userId, bucket: $dayBucket, window_start: $day}
        _inc: {calls: 1}
      ) { calls }
    }`,
    {
      rows: [
        { user_id: userId, bucket: hourBucket, window_start: hour, calls: 0 },
        { user_id: userId, bucket: dayBucket, window_start: day, calls: 0 },
      ],
      userId,
      hourBucket,
      dayBucket,
      hour,
      day,
      old: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    }
  );
  if (overLimit(limit, data.hour?.calls ?? 0, data.day?.calls ?? 0)) {
    throw new HttpError(
      429,
      "You've used a lot of AI sorting today. Penny will be ready to sort more in a little while. You can still sort these by hand.",
      true
    );
  }
}
