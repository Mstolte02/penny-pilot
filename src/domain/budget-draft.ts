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
  const lines: DraftLine[] = [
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
  monthlySetAside = 0
) {
  return safeToSpendToday(draftToBudgetPlan(lines), transactions, now, monthlySetAside);
}

export function draftIsTight(perDay: number) {
  return perDay <= 0;
}
