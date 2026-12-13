import { HANGAR_TOOLS, hangarTiles, hangarXp, tileWouldLock } from '@/domain/hangar-tools';

const quiet = {
  enabled: {},
  hasLoan: false,
  hasGoal: false,
  retirementFilled: false,
  customStyle: false,
  proUnlocked: false,
};

describe('Hangar tool activation', () => {
  test('tools start off, shared budget stays later, and a loan suggests debt payoff', () => {
    const tiles = hangarTiles({ ...quiet, hasLoan: true });
    const byId = Object.fromEntries(tiles.map((tile) => [tile.id, tile]));
    expect(byId.debt?.state).toBe('off');
    expect(byId.debt?.suggested).toBe(true);
    expect(byId.goals?.state).toBe('off');
    expect(byId.goals?.suggested).toBe(false);
    expect(byId.shared?.state).toBe('later');
    expect(tiles.every((tile) => tile.locked === false)).toBe(true);
    expect(hangarXp(tiles)).toBe(0);
  });

  test('turning a tool on earns a badge, and goals already in use count as on', () => {
    const tiles = hangarTiles({
      ...quiet,
      enabled: { debt: true, 'extra-dollar': true },
      hasGoal: true,
      hasLoan: true,
    });
    const byId = Object.fromEntries(tiles.map((tile) => [tile.id, tile]));
    expect(byId.debt?.state).toBe('active');
    expect(byId.debt?.suggested).toBe(false);
    expect(byId.debt?.badge).toBe(true);
    expect(byId.goals?.state).toBe('active');
    expect(byId['extra-dollar']?.state).toBe('active');
    expect(hangarXp(tiles)).toBe(120);
  });

  test('a future Pro tile would lock, and none of the current tools are Pro', () => {
    expect(HANGAR_TOOLS.every((tool) => tool.tier === 'free')).toBe(true);
    expect(tileWouldLock({ id: 'debt', name: 'Debt payoff', tier: 'pro', availability: 'available' }, false, false)).toBe(
      true
    );
    expect(tileWouldLock(HANGAR_TOOLS[0], false, false)).toBe(false);
  });
});
