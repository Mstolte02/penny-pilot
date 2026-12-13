/**
 * First-run order.
 *
 * Sign-in is step one on every platform that uses a real account, including the
 * penny-pilot.net web build. The privacy checkbox lives on that same screen and
 * still writes the versioned consent record. A successful sign-in opens the bank
 * screen. Bank connect is never before sign-in: a signed-out session cannot
 * advance, so Plaid Link is not reachable.
 *
 * There is no welcome step and no closing animation. The last step is the draft
 * the person confirms.
 */

export const WIZARD_FLOW_VERSION = 3;

export const WIZARD_STEPS = [
  { id: 'sign-in', label: 'Sign in' },
  { id: 'bank', label: 'Connect your bank' },
  { id: 'draft', label: "Here's your budget" },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];

export const SIGN_IN_STEP = 0;
export const BANK_CONNECT_STEP = 1;
export const DRAFT_STEP = 2;

/** Older six-step flow (version 2): sign-in, welcome, summon, sort, flight-plan, takeoff. */
const FROM_VERSION_2 = [SIGN_IN_STEP, BANK_CONNECT_STEP, BANK_CONNECT_STEP, DRAFT_STEP, DRAFT_STEP, DRAFT_STEP];

export function wizardStepIndex(id: WizardStepId) {
  return WIZARD_STEPS.findIndex((step) => step.id === id);
}

/**
 * Resume a saved wizard only after we know the session.
 * Version 2 saves map onto the three-step flow.
 * Older saves had no sign-in step (welcome was 0, summon was 1), so their index
 * shifts forward by one and then uses the version 2 map.
 * Signed-out always starts at sign-in, even if a later step was saved.
 */
export function resolveWizardStep(input: {
  savedStep: number | null;
  savedVersion: number | null;
  signedIn: boolean;
}): number {
  if (!input.signedIn) return SIGN_IN_STEP;
  if (input.savedStep == null || !Number.isFinite(input.savedStep)) return SIGN_IN_STEP;
  const step = Math.trunc(input.savedStep);
  if (input.savedVersion === WIZARD_FLOW_VERSION) {
    return Math.min(Math.max(step, SIGN_IN_STEP), DRAFT_STEP);
  }
  if (input.savedVersion === 2) {
    const index = Math.min(Math.max(step, 0), FROM_VERSION_2.length - 1);
    return FROM_VERSION_2[index] ?? BANK_CONNECT_STEP;
  }
  const shifted = Math.min(Math.max(step + 1, 0), FROM_VERSION_2.length - 1);
  return FROM_VERSION_2[shifted] ?? BANK_CONNECT_STEP;
}

/** Sign-in must succeed before the bank screen. The bank and draft screens use their own actions. */
export function canAdvanceWizard(step: number, signedIn: boolean) {
  if (step === SIGN_IN_STEP) return signedIn;
  return false;
}

/**
 * The bank screen has no skip. A file, a linked bank, or two typed numbers
 * (monthly pay and rent or the main bill) are enough to build a draft.
 */
export function canLeaveBankStep(input: { transactionCount: number; manualReady: boolean }) {
  return input.transactionCount > 0 || input.manualReady;
}

/** True when pay and the main bill are both real amounts. */
export function manualBankReady(pay: number, mainBill: number) {
  return Number.isFinite(pay) && pay > 0 && Number.isFinite(mainBill) && mainBill > 0;
}

/**
 * One tap on Connect opens Plaid. There is no confirm step.
 * Signed-out never starts Link or asks the server for a link token.
 */
export function bankConnectIntent(signedIn: boolean): 'open-plaid' | 'require-sign-in' {
  return signedIn ? 'open-plaid' : 'require-sign-in';
}
