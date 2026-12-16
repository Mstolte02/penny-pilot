import { billsForMonth, type BillLine, type BillTransaction } from '@/domain/lifetime-utility';
import { todayLocal } from '@/domain/mobile-finance';
import type { BankAccount } from '@/domain/finance';

export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && todayLocal(new Date(day + 'T12:00:00')) === day;
}

export function daysFrom(now: Date, days: number) {
  return todayLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12));
}

export function upcomingCosts(lines: BillLine[], transactions: BillTransaction[], now: Date, end: string) {
  const today = todayLocal(now);
  const result = [];
  // Include unpaid earlier bills and unknown due dates in the cash check.
  for (let i = 0; i <= 3; i++) {
    const month = new Date(now.getFullYear(), now.getMonth() + i, 1, 12);
    if (todayLocal(month) > end) break;
    for (const bill of billsForMonth(lines, transactions, month)) {
      if (bill.paid) continue;
      const date = bill.dueDay == null ? null : daysFrom(month, bill.dueDay - 1);
      if (date && date > end) continue;
      result.push({ ...bill, date, overdue: date != null && date < today });
    }
  }
  return result;
}

export function checkingAvailable(accounts: BankAccount[], lastSync: string | null, now: Date) {
  const age = now.getTime() - Date.parse(lastSync ?? '');
  if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) return null;
  const checking = accounts.filter(a => a.kind === 'checking' && !a.hidden);
  if (!checking.length || checking.some(a => a.isoCurrencyCode !== 'USD' || !Number.isFinite(a.availableBalance))) return null;
  return checking.reduce((sum, a) => sum + (a.availableBalance ?? 0), 0);
}

export function paydayPlan(now: Date, payday: string | undefined, cash: number | null,
  lines: BillLine[], transactions: BillTransaction[], reserve: number) {
  const today = todayLocal(now);
  if (!payday || !validDay(payday) || payday <= today || payday > daysFrom(now, 62)) return null;
  // Calendar days, including today. Protect bills on payday in case they debit before payroll.
  const days = Math.round((Date.parse(payday) - Date.parse(today)) / 86400000);
  const bills = upcomingCosts(lines, transactions, now, payday);
  const due = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const left = cash == null ? null : cash - due - reserve;
  return { payday, days, due, cash, left, perDay: left == null ? null : Math.max(0, left / days) };
}

export function purchasePreview(remaining: number, days: number, check: ReturnType<typeof paydayPlan>, price: number) {
  const monthly = remaining - price;
  const payday = check?.left == null ? Infinity : check.left - price;
  const limitedByPayday = check != null && payday / check.days < monthly / Math.max(1, days);
  return {
    daily: dailyLimit(remaining, days, check, price),
    balance: limitedByPayday ? payday : monthly,
    window: limitedByPayday ? 'until payday' : 'this month',
  };
}

export function dailyLimit(remaining: number, days: number, check: ReturnType<typeof paydayPlan>, purchase = 0) {
  const budget = (remaining - purchase) / Math.max(1, days);
  const cash = check?.left == null ? Infinity : (check.left - purchase) / check.days;
  return Math.max(0, Math.floor(Math.min(budget, cash) * 100 + 1e-8) / 100);
}
