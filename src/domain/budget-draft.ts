import type { BudgetPlan, MobileTransaction } from '@/domain/mobile-finance';
import { safeToSpendToday } from '@/domain/mobile-finance';
import type { SuggestedBudget } from '@/domain/suggested-budget';

export type DraftLine = {
  id: string;
  section: string;
  name: string;
  type: 'fixed' | 'flexible';
  amount: number;
};

export type BillSummary = {
  name: string;
  amount: number;
  ids: string[];
};

const SMALL_BILL = 40;

export function draftLineId(section: string, name: string) {
  return `${section}::${name}`;
}

export function linesFromSuggestion(suggestion: SuggestedBudget): DraftLine[] {
  return suggestion.lines.map((line) => ({
    id: draftLineId(line.section, line.name),
    section: line.section,
    name: line.name,
    type: line.type,
    amount: line.amount,
  }));
}

/** Two numbers, for someone with no bank and no file. Home then has a real budget. */
export function manualDraft(pay: number, mainBill: number, billName = 'Rent'): {
  incomeMonthly: number;
  lines: DraftLine[];
} {
  const incomeMonthly = Math.max(0, Math.round(pay));
  const bill = Math.max(0, Math.round(mainBill));
  const flexible = Math.max(0, incomeMonthly - bill);
  const name = billName.trim() || 'Rent';
  const lines: DraftLine[] = bill === 0 ? [] : [
    { id: draftLineId('Housing', name), section: 'Housing', name, type: 'fixed', amount: bill },
  ];
  if (flexible > 0) {
    lines.push({
      id: draftLineId('Spending', 'Everything else'),
      section: 'Spending',
      name: 'Everything else',
      type: 'flexible',
      amount: flexible,
    });
  }
  return { incomeMonthly, lines };
}

export function editDraftLine(
  lines: DraftLine[],
  id: string,
  patch: Partial<Pick<DraftLine, 'name' | 'amount'>>
): DraftLine[] {
  return lines.map((line) => {
    if (line.id !== id) return line;
    const name = patch.name !== undefined ? patch.name : line.name;
    const amount =
      patch.amount !== undefined && Number.isFinite(patch.amount) ? Math.max(0, Math.round(patch.amount)) : line.amount;
    return { ...line, name, amount };
  });
}

function sameName(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The categories already in the draft, once each, in draft order. */
export function draftCategoryNames(lines: DraftLine[]): string[] {
  const names: string[] = [];
  for (const line of lines) {
    const name = line.name.trim();
    if (name && !names.some((existing) => sameName(existing, name))) names.push(name);
  }
  return names;
}

/**
 * Why a typed new category can't be saved, or null when it can. A name the draft
 * already has must be picked from the list, so the same category never shows twice.
 */
export function newCategoryProblem(name: string, lines: DraftLine[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Type a name for the new category.';
  if (lines.some((line) => sameName(line.name, trimmed))) {
    return `${trimmed} is already a category. Pick it from the list.`;
  }
  return null;
}

/**
 * Puts a line in a category and sets its amount. When another line already has that
 * category, the two become one line with both amounts added together.
 */
export function moveDraftLine(lines: DraftLine[], id: string, category: string, amount: number): DraftLine[] {
  const line = lines.find((item) => item.id === id);
  const name = category.trim();
  if (!line || !name) return lines;
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : line.amount;
  const target = lines.find((item) => item.id !== id && sameName(item.name, name));
  if (!target) return editDraftLine(lines, id, { name, amount: safeAmount });
  return lines
    .filter((item) => item.id !== id)
    .map((item) => (item.id === target.id ? { ...item, amount: item.amount + safeAmount } : item));
}

/**
 * Large bills stay on their own line. Small ones roll into a single Subscriptions
 * line so the draft is a short list, not every coffee app.
 */
export function presentBills(lines: DraftLine[]): BillSummary[] {
  const fixed = lines.filter((line) => line.type === 'fixed' && line.amount > 0);
  const large = fixed.filter((line) => line.amount >= SMALL_BILL);
  const small = fixed.filter((line) => line.amount < SMALL_BILL);
  const rows: BillSummary[] = large.map((line) => ({
    name: line.name,
    amount: line.amount,
    ids: [line.id],
  }));
  if (small.length >= 2) {
    rows.push({
      name: 'Subscriptions',
      amount: small.reduce((sum, line) => sum + line.amount, 0),
      ids: small.map((line) => line.id),
    });
  } else {
    for (const line of small) rows.push({ name: line.name, amount: line.amount, ids: [line.id] });
  }
  return rows;
}

export function flexibleMonthly(lines: DraftLine[]) {
  return lines.filter((line) => line.type === 'flexible').reduce((sum, line) => sum + line.amount, 0);
}

export function draftToBudgetPlan(lines: DraftLine[]): BudgetPlan {
  const sections = new Map<string, DraftLine[]>();
  for (const line of lines) {
    sections.set(line.section, [...(sections.get(line.section) ?? []), line]);
  }
  return {
    income: [],
    sections: Array.from(sections.entries()).map(([title, sectionLines]) => ({
      title,
      lines: sectionLines.map((line) => ({
        name: line.name,
        type: line.type === 'fixed' ? ('fixed' as const) : ('variable' as const),
        monthly: line.amount,
        match: [[line.section, line.name]] as [string, string][],
      })),
    })),
  };
}

export function draftSafeToSpend(
  lines: DraftLine[],
  transactions: MobileTransaction[],
  now: Date = new Date(),
  monthlySetAside = 0,
  pay: { monthlyIncome?: number; billsToGo?: number } = {}
) {
  return safeToSpendToday(draftToBudgetPlan(lines), transactions, now, { monthlySetAside, ...pay });
}

export function draftIsTight(perDay: number) {
  return perDay <= 0;
}
