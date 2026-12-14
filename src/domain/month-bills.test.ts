import { billsForMonth } from '@/domain/lifetime-utility';

const line = (name: string, amount: number, dueDay: number | null, type: 'fixed' | 'flexible' = 'fixed') => ({
  name,
  section: 'Essentials',
  type,
  amount,
  dueDay,
});

describe('billsForMonth', () => {
  const now = new Date(2026, 1, 10); // February 2026, 28 days

  it('lists fixed bills by due day, clamps to the month, and marks paid', () => {
    const bills = billsForMonth(
      [line('Rent', 1500, 1), line('Phone', 85, 31), line('Groceries', 600, 5, 'flexible'), line('Gym', 25, null)],
      [{ date: '2026-02-01', item: 'Rent', type: 'expense', category: 'Essentials', subcategory: 'Rent' }],
      now
    );
    expect(bills).toEqual([
      { name: 'Rent', section: 'Essentials', amount: 1500, dueDay: 1, paid: true },
      { name: 'Phone', section: 'Essentials', amount: 85, dueDay: 28, paid: false },
      { name: 'Gym', section: 'Essentials', amount: 25, dueDay: null, paid: false },
    ]);
  });
});
