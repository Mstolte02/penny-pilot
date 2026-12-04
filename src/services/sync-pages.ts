export type SyncPage = {
  added: number;
  modified: number;
  removed: number;
  partial?: boolean;
  failures?: string[];
};

/** Keeps calling the function until a page reports that Plaid has no more rows. */
export async function drainSync(fetchPage: () => Promise<SyncPage>, maxPages = 40): Promise<SyncPage> {
  const total: SyncPage = { added: 0, modified: 0, removed: 0, partial: false, failures: [] };
  for (let page = 0; page < maxPages; page += 1) {
    const next = await fetchPage();
    total.added += next.added;
    total.modified += next.modified;
    total.removed += next.removed;
    if (next.failures?.length) total.failures = [...(total.failures ?? []), ...next.failures];
    if (!next.partial) {
      total.partial = false;
      return total;
    }
  }
  total.partial = true;
  return total;
}
