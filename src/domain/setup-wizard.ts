/**
 * First-run wizard order.
 *
 * Sign-in is step one on every platform that uses a real account, including the
 * penny-pilot.net web build. The site and the phone share one Nhost account, and
 * signing in restores `user_app_state` before any other setup. Mock/demo mode
 * already has a signed-in demo user, so local dev can walk the rest of the
 * wizard without Apple or Google.
 *
 * Bank connect is the Summon step, and it is never before sign-in. A signed-out
 * session cannot advance past Sign in, so Plaid Link is not reachable.
 */

export const WIZARD_FLOW_VERSION = 2;

export const WIZARD_STEPS = [
  { id: 'sign-in', spell: 'Sign in' },
  { id: 'welcome', spell: 'Welcome' },
  { id: 'summon', spell: 'Summon' },
  { id: 'sort', spell: 'Sort' },
  { id: 'flight-plan', spell: 'Flight plan' },
  { id: 'takeoff', spell: 'Takeoff' },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];

export const SIGN_IN_STEP = 0;
export const TRANSFORM_STEP = WIZARD_STEPS.length - 1;
export const BANK_CONNECT_STEP = WIZARD_STEPS.findIndex((step) => step.id === 'summon');

export function wizardStepIndex(id: WizardStepId) {
  return WIZARD_STEPS.findIndex((step) => step.id === id);
}

/**
 * Resume a saved wizard only after we know the session. Older saves (version 1)
 * did not have a sign-in step, so their index shifts forward by one.
 * Signed-out always starts at sign-in, even if a later step was saved.
 */
export function resolveWizardStep(input: {
  savedStep: number | null;
  savedVersion: number | null;
  signedIn: boolean;
}): number {
  if (!input.signedIn) return SIGN_IN_STEP;
  if (input.savedStep == null || !Number.isFinite(input.savedStep)) return SIGN_IN_STEP;
  const shifted = input.savedVersion === WIZARD_FLOW_VERSION ? input.savedStep : input.savedStep + 1;
  const maxRestorable = TRANSFORM_STEP - 1;
  return Math.min(Math.max(Math.trunc(shifted), SIGN_IN_STEP), maxRestorable);
}

/** Sign-in must succeed before Next. Later steps, except the finale, can advance. */
export function canAdvanceWizard(step: number, signedIn: boolean) {
  if (step === SIGN_IN_STEP) return signedIn;
  return step >= 0 && step < TRANSFORM_STEP;
}

/**
 * One tap on Connect opens Plaid. There is no confirm step.
 * Signed-out never starts Link or asks the server for a link token.
 */
export function bankConnectIntent(signedIn: boolean): 'open-plaid' | 'require-sign-in' {
  return signedIn ? 'open-plaid' : 'require-sign-in';
}
