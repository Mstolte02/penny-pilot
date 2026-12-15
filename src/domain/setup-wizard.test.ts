import {
  BANK_CONNECT_STEP,
  DRAFT_STEP,
  SIGN_IN_STEP,
  WIZARD_FLOW_VERSION,
  WIZARD_STEPS,
  bankConnectIntent,
  canAdvanceWizard,
  canLeaveBankStep,
  manualBankReady,
  resolveWizardStep,
} from '@/domain/setup-wizard';

describe('setup flow steps', () => {
  test('first run is sign-in, then the bank, then the draft', () => {
    expect(WIZARD_STEPS.map((step) => step.id)).toEqual(['sign-in', 'bank', 'draft']);
    expect(WIZARD_STEPS[SIGN_IN_STEP]?.id).toBe('sign-in');
    expect(WIZARD_STEPS[BANK_CONNECT_STEP]?.id).toBe('bank');
    expect(WIZARD_STEPS[DRAFT_STEP]?.id).toBe('draft');
    expect(BANK_CONNECT_STEP).toBeGreaterThan(SIGN_IN_STEP);
  });

  test('sign-in does not advance until there is a session', () => {
    expect(canAdvanceWizard(SIGN_IN_STEP, false)).toBe(false);
    expect(canAdvanceWizard(SIGN_IN_STEP, true)).toBe(true);
    expect(canAdvanceWizard(BANK_CONNECT_STEP, true)).toBe(false);
    expect(canAdvanceWizard(DRAFT_STEP, true)).toBe(false);
  });

  test('the bank screen waits for transactions or two manual numbers', () => {
    expect(canLeaveBankStep({ transactionCount: 0, manualReady: false })).toBe(false);
    expect(canLeaveBankStep({ transactionCount: 3, manualReady: false })).toBe(true);
    expect(canLeaveBankStep({ transactionCount: 0, manualReady: true })).toBe(true);
    expect(manualBankReady(0, 1200)).toBe(false);
    expect(manualBankReady(4000, 0)).toBe(true);
    expect(manualBankReady(4000, -1)).toBe(false);
    expect(manualBankReady(4000, 1500)).toBe(true);
  });

  test('a signed-out resume cannot land on the bank screen', () => {
    expect(
      resolveWizardStep({
        savedStep: BANK_CONNECT_STEP,
        savedVersion: WIZARD_FLOW_VERSION,
        signedIn: false,
      })
    ).toBe(SIGN_IN_STEP);
  });

  test('a signed-in resume keeps the saved step', () => {
    expect(
      resolveWizardStep({
        savedStep: DRAFT_STEP,
        savedVersion: WIZARD_FLOW_VERSION,
        signedIn: true,
      })
    ).toBe(DRAFT_STEP);
    expect(
      resolveWizardStep({
        savedStep: BANK_CONNECT_STEP,
        savedVersion: WIZARD_FLOW_VERSION,
        signedIn: true,
      })
    ).toBe(BANK_CONNECT_STEP);
  });

  test('an older six-step save lands on the matching short step', () => {
    // Version 2: 0 sign-in, 1 welcome, 2 summon, 3 sort, 4 flight plan, 5 takeoff.
    expect(resolveWizardStep({ savedStep: 0, savedVersion: 2, signedIn: true })).toBe(SIGN_IN_STEP);
    expect(resolveWizardStep({ savedStep: 1, savedVersion: 2, signedIn: true })).toBe(BANK_CONNECT_STEP);
    expect(resolveWizardStep({ savedStep: 2, savedVersion: 2, signedIn: true })).toBe(BANK_CONNECT_STEP);
    expect(resolveWizardStep({ savedStep: 4, savedVersion: 2, signedIn: true })).toBe(DRAFT_STEP);
  });

  test('a pre-sign-in save shifts forward onto the short flow', () => {
    // Version 1 step 1 was the bank step. It resumes on Connect your bank.
    expect(resolveWizardStep({ savedStep: 1, savedVersion: null, signedIn: true })).toBe(BANK_CONNECT_STEP);
    expect(resolveWizardStep({ savedStep: 3, savedVersion: 1, signedIn: true })).toBe(DRAFT_STEP);
  });

  test('connect opens Plaid on the first tap when signed in, and does not when signed out', () => {
    expect(bankConnectIntent(true)).toBe('open-plaid');
    expect(bankConnectIntent(false)).toBe('require-sign-in');
  });
});
