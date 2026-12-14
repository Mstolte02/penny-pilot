import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { billsForMonth } from '@/domain/lifetime-utility';
import {
  monthKey,
  safeToSpendToday,
  type MobileTransaction,
  type SafeToSpend,
} from '@/domain/mobile-finance';
import {
  SET_ASIDE_OFF_KEY,
  mergeSetAsides,
  monthlySetAsideTotal,
  plannedSetAsides,
  setAsideMerchants,
  yearlyFromCharges,
  yearlyFromStreams,
  type SetAsideItem,
} from '@/domain/set-aside';
import type { RecurringStream } from '@/domain/suggested-budget';
import { planFromLines, type PlanLine } from '@/services/finance-store';

/**
 * One place for the daily number. Today, "Can I afford", and the reminder all read
 * it from here, so they always agree.
 */
export type SafeToSpendInput = {
  planLines: PlanLine[];
  transactions: MobileTransaction[];
  recurringStreams: RecurringStream[];
  plannedExpenses: { id: string; name: string; date: string; amount: number }[];
  /** Set-aside ids the person turned off. */
  setAsideOff: readonly string[];
  /** Take-home pay the person gave. Used until this month's pay has landed. */
  expectedMonthlyIncome?: number | null;
  now?: Date;
};

export type SafeToSpendView = {
  safe: SafeToSpend;
  setAsides: SetAsideItem[];
  setAsideMonthly: number;
  /** Pay for the month: what has landed, or what is expected if that is more. */
  income: number;
  /** All money out this month so far. */
  spent: number;
  /** Bills on the plan not paid yet this month. */
  billsToGo: number;
  /** Income less what is spent and the bills still to come. */
  left: number;
};

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendView {
  const now = input.now ?? new Date();
  const setAsides = mergeSetAsides(
    yearlyFromStreams(input.recurringStreams),
    yearlyFromCharges(input.transactions, now),
    plannedSetAsides(input.plannedExpenses, now)
  );
  const off = new Set(input.setAsideOff);
  const setAsideMonthly = monthlySetAsideTotal(setAsides, off);
  const safe = safeToSpendToday(planFromLines(input.planLines), input.transactions, now, {
    monthlySetAside: setAsideMonthly,
    setAsideMerchants: setAsideMerchants(setAsides, off),
  });

  const thisMonth = input.transactions.filter((row) => monthKey(row.date) === safe.month);
  const landed = thisMonth
    .filter((row) => row.type === 'income')
    .reduce((sum, row) => sum + row.moneyIn, 0);
  const expected = Number(input.expectedMonthlyIncome) > 0 ? Number(input.expectedMonthlyIncome) : 0;
  const income = Math.max(landed, expected);
  const spent = thisMonth
    .filter((row) => row.type === 'expense')
    .reduce((sum, row) => sum + row.moneyOut, 0);
  const billsToGo = billsForMonth(input.planLines, input.transactions, now)
    .filter((bill) => !bill.paid)
    .reduce((sum, bill) => sum + bill.amount, 0);

  return {
    safe,
    setAsides,
    setAsideMonthly,
    income,
    spent,
    billsToGo,
    left: income - spent - billsToGo,
  };
}

export async function readSetAsideOff(): Promise<string[]> {
  try {
    const value = await AsyncStorage.getItem(SET_ASIDE_OFF_KEY);
    if (!value) return [];
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** The set-aside ids the person turned off, read once when the screen opens. */
export function useSetAsideOff() {
  const [off, setOff] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void readSetAsideOff().then((ids) => {
      if (live) setOff(ids);
    });
    return () => {
      live = false;
    };
  }, []);
  return off;
}
