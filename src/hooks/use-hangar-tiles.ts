import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { BUDGET_STYLE_KEY } from '@/constants/penny-voice';
import { HANGAR_TOOLS_KEY, hangarTiles, type HangarToolId } from '@/domain/hangar-tools';
import { useFinance } from '@/services/finance-store';

type EnabledMap = Partial<Record<HangarToolId, boolean>>;

function parseEnabled(value: string | null): EnabledMap {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as EnabledMap) : {};
  } catch {
    return {};
  }
}

/**
 * The Hangar tools and whether each is on, from the same signals the Hangar screen
 * uses. Call `reload` when the menu opens, so a tool turned on elsewhere shows as on.
 */
export function useHangarTiles() {
  const { planLines, goals, lifeProfile, bankAccounts } = useFinance();
  const [enabled, setEnabled] = useState<EnabledMap>({});
  const [savedStyle, setSavedStyle] = useState<string | null>(null);

  const reload = useCallback(() => {
    AsyncStorage.getItem(HANGAR_TOOLS_KEY)
      .then((value) => setEnabled(parseEnabled(value)))
      .catch(() => {});
    AsyncStorage.getItem(BUDGET_STYLE_KEY)
      .then(setSavedStyle)
      .catch(() => {});
  }, []);

  useEffect(reload, [reload]);

  const tiles = useMemo(() => {
    const hasLoan =
      bankAccounts.some((account) => account.kind === 'loan') ||
      planLines.some((line) => (line.balance ?? 0) > 0 || (line.apr ?? 0) > 0 || /loan|debt/i.test(line.section));
    return hangarTiles({
      enabled,
      hasLoan,
      hasGoal: goals.length > 0,
      retirementFilled: lifeProfile.age != null && lifeProfile.retirementContributionPct != null,
      customStyle: savedStyle != null && savedStyle !== 'guided-flexible',
      proUnlocked: false,
    });
  }, [bankAccounts, enabled, goals.length, lifeProfile.age, lifeProfile.retirementContributionPct, planLines, savedStyle]);

  return { tiles, reload };
}
