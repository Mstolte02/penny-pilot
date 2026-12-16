import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { PennyBadge, PillButton } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { formatTransactionMoney, type CategoryOption } from '@/components/transaction-review';
import { Radius, Spacing } from '@/constants/theme';
import {
  agreedGroups,
  buildReviewGroups,
  choiceLabel,
  sortingExamples,
  sureGroups,
  type AiGuess,
  type ReviewGroup,
} from '@/domain/review-groups';
import { useTheme } from '@/hooks/use-theme';
import { appStateService, categorizationService } from '@/services';
import { aiAllowed, AI_CACHE } from '@/services/ai-preference';
import type { StoredTransaction } from '@/services/finance-store';
import { rememberedMerchantChoice, type MerchantChoice } from '@/services/merchant-memory';

/** Merchants per request, and requests at once. 12 merchants take about 2 seconds. */
const AI_BATCH_SIZE = 12;
const AI_PARALLEL = 4;

async function loadSavedGuesses(owner: string): Promise<Record<string, AiGuess>> {
  try {
    const raw = await AsyncStorage.getItem(AI_CACHE);
    const cached = raw && JSON.parse(raw);
    return cached?.owner === owner ? cached.guesses : {};
  } catch {
    return {};
  }
}

/** A row as it was before Penny filed it by itself, so Undo can put it back. */
export type FiledSnapshot = Pick<
  StoredTransaction,
  'id' | 'category' | 'subcategory' | 'type' | 'needsReview' | 'categorySource'
>;

export function BatchReviewModal({
  visible,
  rows,
  allTransactions,
  categoryOptions,
  onClose,
  onApplyGroup,
  onRestore,
  onOneAtATime,
}: {
  visible: boolean;
  /** Rows waiting for review. */
  rows: StoredTransaction[];
  /** Every row, for "you picked this before". */
  allTransactions: StoredTransaction[];
  categoryOptions: CategoryOption[];
  onClose: () => void;
  onApplyGroup: (ids: string[], category: string, subcategory: string | null) => void;
  /** Puts rows Penny filed by itself back the way they were. */
  onRestore: (rows: FiledSnapshot[]) => void;
  /** Opens the one-by-one review for these rows. */
  onOneAtATime: (ids: string[]) => void;
}) {
  const theme = useTheme();
  const [aiGuesses, setAiGuesses] = useState<Record<string, AiGuess>>({});
  const [aiOwner, setAiOwner] = useState<string | null>(null);
  const session = useRef(0);
  const [asking, setAsking] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  /** Picks the person changed on a group before accepting it. */
  const [picked, setPicked] = useState<Record<string, MerchantChoice>>({});
  const [openPicker, setOpenPicker] = useState<string | null>(null);
  const askedKeys = useRef(new Set<string>());
  /** Groups Penny already filed by itself this session, so Undo does not refile them. */
  const autoFiledKeys = useRef(new Set<string>());
  const [filed, setFiled] = useState<FiledSnapshot[]>([]);
  const examples = useMemo(() => sortingExamples(allTransactions), [allTransactions]);

  const known = useMemo(() => {
    const set = new Set<string>();
    for (const option of categoryOptions) {
      set.add(`${option.category}::`);
      for (const sub of option.subcategories) set.add(`${option.category}::${sub}`);
    }
    return set;
  }, [categoryOptions]);

  const { groups, oneAtATime, toAsk } = useMemo(
    () =>
      buildReviewGroups(rows, {
        remembered: (merchant) => rememberedMerchantChoice(allTransactions, merchant),
        aiGuesses,
        isKnownCategory: (category, subcategory) =>
          known.has(`${category}::${subcategory ?? ''}`),
      }),
    [rows, allTransactions, aiGuesses, known]
  );
  const sure = sureGroups(groups).filter((group) => !picked[group.key]);

  const pickerChoices = useMemo(
    () =>
      categoryOptions
        .filter((option) => option.category !== 'Income')
        .flatMap((option): MerchantChoice[] =>
          option.subcategories.length > 0
            ? option.subcategories.map((sub) => ({ category: option.category, subcategory: sub }))
            : [{ category: option.category, subcategory: null }]
        ),
    [categoryOptions]
  );

  useEffect(() => {
    const token = ++session.current;
    if (!visible) return;
    void (async () => {
      const owner = await appStateService.currentUserId().catch(() => null);
      if (!owner || !(await aiAllowed(owner))) return;
      const saved = await loadSavedGuesses(owner);
      if (session.current === token) {
        setAiGuesses(saved);
        setAiOwner(owner);
      }
    })();
    return () => { session.current = token + 1; };
  }, [visible]);

  // Ask the AI once per open about each merchant it has not seen, with every signal.
  useEffect(() => {
    if (!visible || asking || !aiOwner) return;
    const token = session.current;
    const fresh = toAsk.filter((entry) => !askedKeys.current.has(entry.key));
    if (fresh.length === 0 || categoryOptions.length === 0) return;
    for (const entry of fresh) askedKeys.current.add(entry.key);
    setAsking(true);
    setAiNote(null);
    const categories = categoryOptions.filter((option) => option.category !== 'Income');

    // Small batches finish well inside the function's 10-second limit. A few run at
    // once, biggest merchants first, and each batch's answers show as soon as they land.
    const batches: (typeof fresh)[] = [];
    for (let start = 0; start < fresh.length; start += AI_BATCH_SIZE) {
      batches.push(fresh.slice(start, start + AI_BATCH_SIZE));
    }
    let saving = Promise.resolve();
    let failed = 0;
    const askBatch = async (batch: typeof fresh) => {
      const keyByName = new Map(batch.map((entry) => [entry.merchant.trim().toLowerCase(), entry.key]));
      const send = async () => {
        if (token !== session.current || await appStateService.currentUserId() !== aiOwner) return [];
        return categorizationService.guessMerchants(
          batch.map(({ key: _key, ...entry }) => entry),
          categories,
          examples
        );
      };
      let guesses;
      try {
        guesses = await send();
      } catch {
        try {
          guesses = await send();
        } catch {
          failed += batch.length;
          return;
        }
      }
      saving = saving.then(async () => {
        const saved = await loadSavedGuesses(aiOwner);
        if (token !== session.current || !(await aiAllowed(aiOwner))) return;
        for (const guess of guesses) {
          const key = keyByName.get(guess.merchant.trim().toLowerCase());
          if (key) saved[key] = { splitAt: guess.splitAt, over: guess.over, under: guess.under };
        }
        if (token !== session.current) return;
        await AsyncStorage.setItem(AI_CACHE, JSON.stringify({ owner: aiOwner, guesses: saved })).catch(() => {});
        if (token === session.current) setAiGuesses(saved);
      });
      await saving;
    };
    const worker = async () => {
      for (let batch = batches.shift(); batch; batch = batches.shift()) await askBatch(batch);
    };
    void Promise.all(Array.from({ length: AI_PARALLEL }, worker)).finally(() => {
      if (token !== session.current) return;
      if (failed > 0) setAiNote(`Penny could not guess ${failed} merchants right now. Sort those by hand.`);
      setAsking(false);
    });
  }, [visible, asking, toAsk, categoryOptions, examples, aiOwner]);

  // When the AI agrees with what the person picked before, file it without asking.
  useEffect(() => {
    if (!visible) return;
    const fresh = agreedGroups(groups).filter((group) => !autoFiledKeys.current.has(group.key));
    if (fresh.length === 0) return;
    const byId = new Map(rows.map((row) => [row.id, row]));
    const snapshots: FiledSnapshot[] = [];
    for (const group of fresh) {
      autoFiledKeys.current.add(group.key);
      for (const id of group.ids) {
        const row = byId.get(id);
        if (row) {
          snapshots.push({
            id,
            category: row.category,
            subcategory: row.subcategory,
            type: row.type,
            needsReview: row.needsReview,
            categorySource: row.categorySource ?? 'none',
          });
        }
      }
      if (group.suggestion) onApplyGroup(group.ids, group.suggestion.category, group.suggestion.subcategory);
    }
    setFiled((current) => [...current, ...snapshots]);
  }, [visible, groups, rows, onApplyGroup]);

  const close = () => {
    setFiled([]);
    onClose();
  };

  const undoFiled = () => {
    onRestore(filed);
    setFiled([]);
  };

  const choiceFor = (group: ReviewGroup): MerchantChoice | null => picked[group.key] ?? group.suggestion;

  const accept = (group: ReviewGroup) => {
    const choice = choiceFor(group);
    if (!choice) return;
    onApplyGroup(group.ids, choice.category, choice.subcategory);
    setOpenPicker(null);
  };

  const acceptAll = () => {
    for (const group of sure) {
      if (group.suggestion) onApplyGroup(group.ids, group.suggestion.category, group.suggestion.subcategory);
    }
  };

  const sureCount = sure.reduce((sum, group) => sum + group.ids.length, 0);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong }]}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <ThemedText type="section">Sort by merchant</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {rows.length} left to review · {groups.length} merchants
              </ThemedText>
            </View>
            <Pressable onPress={close} hitSlop={10}>
              <ThemedText type="smallBold" themeColor="textSecondary" style={styles.close}>
                ✕
              </ThemedText>
            </Pressable>
          </View>

          {rows.length === 0 ? (
            <View style={styles.done}>
              <PennyBadge expression="celebrating" size={72} />
              <ThemedText type="smallBold">All caught up. Every charge has a category.</ThemedText>
              <PillButton tone="primary" onPress={close}>
                Done
              </PillButton>
            </View>
          ) : (
            <>
              {filed.length > 0 ? (
                <View style={[styles.filedBar, { backgroundColor: theme.backgroundSelected, borderColor: theme.border }]}>
                  <Ionicons name="checkmark-done-outline" size={20} color={theme.success} />
                  <ThemedText type="small" style={styles.headerCopy}>
                    Filed {filed.length} {filed.length === 1 ? 'transaction' : 'transactions'} where you and Penny agree
                  </ThemedText>
                  <Pressable onPress={undoFiled} hitSlop={8} accessibilityRole="button">
                    <ThemedText type="smallBold" style={{ color: theme.primary }}>
                      Undo
                    </ThemedText>
                  </Pressable>
                </View>
              ) : null}

              {sure.length > 0 ? (
                <View style={[styles.sureBar, { backgroundColor: theme.navy }]}>
                  <View style={styles.headerCopy}>
                    <ThemedText type="smallBold" style={{ color: theme.stitch }}>
                      Penny is sure about {sureCount} {sureCount === 1 ? 'transaction' : 'transactions'}
                    </ThemedText>
                    <ThemedText type="small" style={{ color: '#E8E1D4' }}>
                      Your past picks and Penny agree
                    </ThemedText>
                  </View>
                  <PillButton tone="primary" onPress={acceptAll}>
                    Accept all
                  </PillButton>
                </View>
              ) : null}

              {!aiOwner && rows.length > 0 && (
                <ThemedText type="small" themeColor="textSecondary">
                  {process.env.EXPO_PUBLIC_DATA_SOURCE === 'nhost'
                    ? 'AI suggestions are off. You can enable them in Settings.'
                    : 'Demo mode uses your categories and merchant history.'}
                </ThemedText>
              )}
              {asking ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Penny is looking up new merchants…
                </ThemedText>
              ) : aiNote ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {aiNote}
                </ThemedText>
              ) : null}

              <ScrollView style={styles.list} contentContainerStyle={styles.listBody} keyboardShouldPersistTaps="handled">
                {groups.map((group) => {
                  const choice = choiceFor(group);
                  const pickerOpen = openPicker === group.key;
                  return (
                    <View key={group.key} style={[styles.row, { borderColor: theme.border }]}>
                      <View style={styles.rowTop}>
                        <View style={styles.headerCopy}>
                          <ThemedText type="smallBold" numberOfLines={1}>
                            {group.merchant}
                            {group.band ? (
                              <ThemedText type="small" style={{ color: theme.leather }}>{` · ${group.band}`}</ThemedText>
                            ) : null}
                            {` · ${group.ids.length}`}
                          </ThemedText>
                          <ThemedText type="small" themeColor="textSecondary">
                            {formatTransactionMoney(group.total)}
                          </ThemedText>
                        </View>
                        {group.suggestion?.sure && !picked[group.key] ? (
                          <Ionicons name="checkmark-circle-outline" size={20} color={theme.success} accessibilityLabel="Penny is sure" />
                        ) : null}
                        <Pressable
                          disabled={!choice}
                          onPress={() => accept(group)}
                          accessibilityLabel={`Accept ${group.merchant}${group.band ? ` ${group.band}` : ''}`}
                          style={[
                            styles.check,
                            { backgroundColor: choice ? theme.success : theme.backgroundSelected, borderColor: theme.border },
                          ]}>
                          <ThemedText type="smallBold" style={{ color: choice ? '#FFFFFF' : theme.textSecondary }}>
                            ✓
                          </ThemedText>
                        </Pressable>
                      </View>
                      <Pressable
                        onPress={() => setOpenPicker(pickerOpen ? null : group.key)}
                        style={[styles.category, { borderColor: theme.border, backgroundColor: theme.background }]}>
                        <ThemedText type="smallBold" numberOfLines={1} style={styles.categoryText}>
                          {choice ? choiceLabel(choice) : 'Choose a category'}
                        </ThemedText>
                        <ThemedText type="small" themeColor="textSecondary">
                          {pickerOpen ? '⌃' : '⌄'}
                        </ThemedText>
                      </Pressable>
                      {pickerOpen ? (
                        <ScrollView nestedScrollEnabled style={[styles.picker, { borderColor: theme.border }]}>
                          {pickerChoices.map((option) => {
                            const label = choiceLabel(option);
                            return (
                              <Pressable
                                key={label}
                                onPress={() => {
                                  setPicked((current) => ({ ...current, [group.key]: option }));
                                  setOpenPicker(null);
                                }}
                                style={styles.pickerOption}>
                                <ThemedText type="small">{label}</ThemedText>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>

              {oneAtATime.length > 0 ? (
                <PillButton onPress={() => onOneAtATime(oneAtATime.map((row) => row.id))}>
                  {`One at a time (${oneAtATime.length} payments to people or cash)`}
                </PillButton>
              ) : null}
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  sheet: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '90%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  close: {
    fontSize: 17,
  },
  done: {
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
  filedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  sureBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Radius.card,
    padding: Spacing.three,
  },
  list: {
    flexGrow: 0,
  },
  listBody: {
    gap: Spacing.two,
  },
  row: {
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  check: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  categoryText: {
    flexShrink: 1,
  },
  picker: {
    maxHeight: 220,
    borderWidth: 1,
    borderRadius: Radius.card,
  },
  pickerOption: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
});
