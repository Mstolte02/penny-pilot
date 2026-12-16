import type { MobileTransaction } from '@/domain/mobile-finance';

export type Split = { category: string; subcategory: string | null; amount: number };
export type SplitDraft = Omit<Split, 'amount'> & { amount: string };

export function parseSplit(draft: SplitDraft | undefined, total: number, category: string): Split | undefined {
  if (!draft || !draft.category || draft.category === category ||
    ['Income', 'Transfers', 'Uncategorized'].includes(draft.category) ||
    !/^\d*\.?\d{0,2}$/.test(draft.amount.trim())) return;
  const amount = Number(draft.amount);
  if (!(amount > 0 && Math.round(amount * 100) < Math.round(total * 100))) return;
  return { ...draft, amount };
}

export function splitDraft(split?: Split): SplitDraft | undefined {
  return split && { ...split, amount: String(split.amount) };
}

// The bank feed, edit paths and backups keep one original row. Both parts point back to it.
export function spendingRows<T extends MobileTransaction & { split?: Split }>(rows: T[]): T[] {
  return rows.flatMap<T>(row => {
    const split = row.split;
    if (row.type !== 'expense' || !split || !parseSplit(splitDraft(split), row.moneyOut, row.category)) return [row];
    const remainder = (Math.round(row.moneyOut * 100) - Math.round(split.amount * 100)) / 100;
    return [
      { ...row, split: undefined, moneyOut: remainder, amount: -remainder },
      { ...row, ...split, split: undefined, moneyOut: split.amount, amount: -split.amount },
    ];
  });
}
