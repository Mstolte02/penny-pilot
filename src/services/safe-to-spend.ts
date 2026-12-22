import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { checkingAvailable, dailyLimit, paydayPlan } from '@/domain/daily-plan';

import { billsForMonth, observedMonthlyIncome } from '@/domain/lifetime-utility';
import {
  monthKey,
  safeToSpendToday,
  todayLocal,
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
import { spendingRows } from '@/domain/allocations';
import { useFinance, planFromLines, type PlanLine } from '@/services/finance-store';

/**
 * Shared monthly plan for Today and the purchase check.
 */
export type SafeToSpendInput = {
  planLines: PlanLine[];
  transactions: MobileTransaction[];
  recurringStreams: RecurringStream[];
  plannedExpenses: { id: string; name: string; date: string; amount: number; saved?: number; startMonth?: string }[];
  /** Set-aside ids the person turned off. */
  setAsideOff: readonly string[];
  /** Take-home pay the person gave. Used until this month's pay has landed. */
  expectedMonthlyIncome?: number | null;
  manualStart?: string;
  now?: Date;
};

export type SafeToSpendView = {
  safe: SafeToSpend;
  setAsides: SetAsideItem[];
  setAsideMonthly: number;
  landed: number;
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
  const spending = spendingRows(input.transactions);
  const billsToGo = billsForMonth(input.planLines, spending, now)
    .filter((bill) => !bill.paid)
    .reduce((sum, bill) => sum + bill.amount, 0);
  const landed = input.transactions
    .filter((row) => row.type === 'income' && monthKey(row.date) === monthKey(todayLocal(now)))
    .reduce((sum, row) => sum + row.moneyIn, 0);
  // Pay the person gave comes first, then the average of past full months. A first
  // paycheck on its own is not a month of pay, so it sets no limit.
  const stated = Number(input.expectedMonthlyIncome) > 0 ? Number(input.expectedMonthlyIncome) : 0;
  const usual = stated || observedMonthlyIncome(input.transactions, now);
  const monthlyIncome = usual > 0 ? Math.max(landed, usual) : undefined;
  const safe = safeToSpendToday(planFromLines(input.planLines), spending, now, {
    monthlySetAside: setAsideMonthly,
    manualStart: input.manualStart,
    setAsideMerchants: setAsideMerchants(setAsides, off),
    monthlyIncome,
    billsToGo,
  });

  const thisMonth = input.transactions.filter((row) => monthKey(row.date) === safe.month);
  const income = monthlyIncome ?? landed;
  const spent = thisMonth
    .filter((row) => row.type === 'expense')
    .reduce((sum, row) => sum + row.moneyOut, 0);

  return {
    safe,
    setAsides,
    setAsideMonthly,
    income,
    landed,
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


export function useSetAsideOff() {
  const [off, setOff] = useState<string[]>([]);
  useFocusEffect(useCallback(() => {
    let live = true;
    void readSetAsideOff().then((ids) => {
      if (live) setOff(ids);
    });
    return () => {
      live = false;
    };
  }, []));
  return off;
}

export function usePlanClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = setInterval(refresh, 60000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => { clearInterval(timer); listener.remove(); };
  }, []);
  return now;
}

export function useDailyPlan() {
  const { planLines, transactions, spending, recurringStreams, plannedExpenses, lifeProfile, bankAccounts, bankSync } = useFinance();
  const setAsideOff = useSetAsideOff();
  const now = usePlanClock();
  return useMemo(() => {
    const numbers = computeSafeToSpend({ planLines, transactions, recurringStreams, plannedExpenses,
      setAsideOff, manualStart: lifeProfile.manualStart, expectedMonthlyIncome: lifeProfile.monthlyTakeHome, now });
    const last = bankSync.lastSyncedAt;
    const cash = checkingAvailable(bankAccounts, bankSync.status === 'done' ? last : null, now);
    const check = paydayPlan(now, lifeProfile.nextPayday, cash, planLines, spending, numbers.setAsideMonthly);
    const { safe } = numbers;
    const daily = dailyLimit(safe.remaining, safe.daysLeft, check);
    const time = last ? new Date(last).toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }) : null;
    const syncLabel = bankSync.status === 'error' ? 'Sync failed · check your bank'
      : bankSync.status === 'syncing' ? 'Updating accounts…'
      : bankAccounts.length && time ? 'Last sync ' + time
      : bankAccounts.length || transactions.some(t => t.source === 'bank') ? 'Bank update unconfirmed'
      : 'Based on your entries';
    return { ...numbers, check, daily, cash, syncLabel, now };
  }, [now, lifeProfile, planLines, transactions, spending, recurringStreams, plannedExpenses, setAsideOff, bankAccounts, bankSync]);
}
