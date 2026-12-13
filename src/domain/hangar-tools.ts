/**
 * Optional tools. Each is off until the person adds it.
 * `tier: 'pro'` is reserved for a future paid tier. Nothing is Pro today, so the
 * grid never shows a padlock. A locked tile is the only place a padlock would go.
 */

export type HangarToolId =
  | 'retirement'
  | 'debt'
  | 'goals'
  | 'styles'
  | 'net-worth'
  | 'extra-dollar'
  | 'shared';

export type HangarTier = 'free' | 'pro';

export type HangarTool = {
  id: HangarToolId;
  name: string;
  tier: HangarTier;
  /** 'later' cannot be turned on. */
  availability: 'available' | 'later';
};

export const HANGAR_TOOLS: HangarTool[] = [
  { id: 'retirement', name: 'Retirement and income plan', tier: 'free', availability: 'available' },
  { id: 'debt', name: 'Debt payoff', tier: 'free', availability: 'available' },
  { id: 'goals', name: 'Goals', tier: 'free', availability: 'available' },
  { id: 'styles', name: 'Other budget styles', tier: 'free', availability: 'available' },
  { id: 'net-worth', name: 'Net worth and growth', tier: 'free', availability: 'available' },
  { id: 'extra-dollar', name: 'Extra-dollar tool', tier: 'free', availability: 'available' },
  { id: 'shared', name: 'Shared budget', tier: 'free', availability: 'later' },
];

export const HANGAR_TOOLS_KEY = 'penny:hangarTools';

export type HangarSignals = {
  enabled: Partial<Record<HangarToolId, boolean>>;
  /** A loan account, or a plan line that already has a balance or APR. */
  hasLoan: boolean;
  hasGoal: boolean;
  retirementFilled: boolean;
  customStyle: boolean;
  /** Future paid tier. False means no tile is locked. */
  proUnlocked: boolean;
};

export type HangarTileState = {
  id: HangarToolId;
  name: string;
  state: 'active' | 'off' | 'later';
  suggested: boolean;
  /** True only for a Pro tile the person has not unlocked. None are Pro today. */
  locked: boolean;
  badge: boolean;
};

export function hangarTiles(input: HangarSignals): HangarTileState[] {
  return HANGAR_TOOLS.map((tool) => {
    if (tool.availability === 'later') {
      return {
        id: tool.id,
        name: tool.name,
        state: 'later',
        suggested: false,
        locked: false,
        badge: false,
      };
    }
    const turnedOn =
      input.enabled[tool.id] === true ||
      (tool.id === 'goals' && input.hasGoal) ||
      (tool.id === 'retirement' && input.retirementFilled) ||
      (tool.id === 'styles' && input.customStyle);
    const locked = tool.tier === 'pro' && !input.proUnlocked && !turnedOn;
    const suggested = !turnedOn && !locked && tool.id === 'debt' && input.hasLoan;
    return {
      id: tool.id,
      name: tool.name,
      state: turnedOn ? 'active' : 'off',
      suggested,
      locked,
      badge: turnedOn,
    };
  });
}

export function hangarXp(tiles: HangarTileState[]) {
  return tiles.filter((tile) => tile.badge).length * 40;
}

/** A catalog entry marked Pro locks until `proUnlocked`. Used so the model can grow a paid tier. */
export function tileWouldLock(tool: HangarTool, proUnlocked: boolean, turnedOn: boolean) {
  return tool.tier === 'pro' && !proUnlocked && !turnedOn;
}
