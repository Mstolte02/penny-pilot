export type SyncPage = {
  added: number;
  modified: number;
  removed: number;
  partial?: boolean;
  failures?: string[];
  /** False while Plaid is still preparing months beyond the first window. */
  historicalComplete?: boolean;
  updateStatus?: string | null;
};

/** Keeps calling the function until a page reports that Plaid has no more rows. */
export async function drainSync(fetchPage: () => Promise<SyncPage>, maxPages = 40): Promise<SyncPage> {
  const total: SyncPage = { added: 0, modified: 0, removed: 0, partial: false, failures: [] };
  for (let page = 0; page < maxPages; page += 1) {
    const next = await fetchPage();
    total.added += next.added;
    total.modified += next.modified;
    total.removed += next.removed;
    total.updateStatus = next.updateStatus ?? total.updateStatus;
    if (next.failures?.length) total.failures = [...(total.failures ?? []), ...next.failures];
    if (!next.partial) {
      total.partial = false;
      total.historicalComplete = next.historicalComplete === true;
      return total;
    }
    total.historicalComplete = false;
  }
  total.partial = true;
  total.historicalComplete = false;
  return total;
}
