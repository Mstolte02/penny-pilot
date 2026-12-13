export type StoredRecurringStream = {
  direction: 'inflow' | 'outflow';
  merchant: string;
  frequency: string;
  averageAmount: number;
  pfcPrimary: string | null;
  pfcDetailed: string | null;
  isActive: boolean;
};

type PlaidAmount = number | { amount?: number } | null | undefined;

type PlaidStream = {
  merchant_name?: string | null;
  description?: string | null;
  frequency?: string | null;
  average_amount?: PlaidAmount;
  last_amount?: PlaidAmount;
  is_active?: boolean;
  status?: string | null;
  personal_finance_category?: { primary?: string; detailed?: string } | null;
};

function amountOf(value: PlaidAmount) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.abs(value);
  if (value && typeof value === 'object' && typeof value.amount === 'number') return Math.abs(value.amount);
  return 0;
}

function streamFrom(direction: 'inflow' | 'outflow', stream: PlaidStream): StoredRecurringStream | null {
  if (stream.is_active === false || stream.status === 'TOMBSTONED') return null;
  const averageAmount = amountOf(stream.average_amount) || amountOf(stream.last_amount);
  if (averageAmount <= 0) return null;
  const merchant = (stream.merchant_name || stream.description || '').trim();
  if (!merchant) return null;
  return {
    direction,
    merchant,
    frequency: stream.frequency || 'UNKNOWN',
    averageAmount,
    pfcPrimary: stream.personal_finance_category?.primary ?? null,
    pfcDetailed: stream.personal_finance_category?.detailed ?? null,
    isActive: true,
  };
}

/** Keeps the fields the phone needs from `/transactions/recurring/get`. */
export function normalizeRecurringStreams(
  payload: { inflow_streams?: unknown[]; outflow_streams?: unknown[] } | null | undefined
): StoredRecurringStream[] {
  if (!payload) return [];
  const inflow = (payload.inflow_streams ?? []) as PlaidStream[];
  const outflow = (payload.outflow_streams ?? []) as PlaidStream[];
  return [
    ...inflow.map((stream) => streamFrom('inflow', stream)),
    ...outflow.map((stream) => streamFrom('outflow', stream)),
  ].filter((stream): stream is StoredRecurringStream => stream !== null);
}

export function recurringIsFresh(stored: unknown, now: number, maxAgeMs: number) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false;
  const fetchedAt = (stored as { fetchedAt?: unknown }).fetchedAt;
  if (typeof fetchedAt !== 'string') return false;
  const then = new Date(fetchedAt).getTime();
  return Number.isFinite(then) && now - then < maxAgeMs;
}
