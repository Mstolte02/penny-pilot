import {
  BANK_CONNECT_STEP,
  SIGN_IN_STEP,
  WIZARD_FLOW_VERSION,
  WIZARD_STEPS,
  bankConnectIntent,
  canAdvanceWizard,
  resolveWizardStep,
} from '@/domain/setup-wizard';

describe('setup wizard order', () => {
  test('a new user signs in before any other spell, including bank connect', () => {
    expect(WIZARD_STEPS.map((step) => step.id)).toEqual([
      'sign-in',
      'welcome',
      'summon',
      'sort',
      'flight-plan',
      'takeoff',
    ]);
    expect(WIZARD_STEPS[SIGN_IN_STEP]?.id).toBe('sign-in');
    expect(BANK_CONNECT_STEP).toBeGreaterThan(SIGN_IN_STEP);
    expect(WIZARD_STEPS[BANK_CONNECT_STEP]?.id).toBe('summon');
  });

  test('Next stays on sign-in until there is a session', () => {
    expect(canAdvanceWizard(SIGN_IN_STEP, false)).toBe(false);
    expect(canAdvanceWizard(SIGN_IN_STEP, true)).toBe(true);
    expect(canAdvanceWizard(BANK_CONNECT_STEP, true)).toBe(true);
  });

  test('a signed-out resume cannot land on bank connect', () => {
    expect(
      resolveWizardStep({
        savedStep: BANK_CONNECT_STEP,
        savedVersion: WIZARD_FLOW_VERSION,
        signedIn: false,
      })
    ).toBe(SIGN_IN_STEP);
  });

  test('a signed-in resume keeps the saved step, and a pre-sign-in save shifts forward', () => {
    expect(
      resolveWizardStep({
        savedStep: BANK_CONNECT_STEP,
        savedVersion: WIZARD_FLOW_VERSION,
        signedIn: true,
      })
    ).toBe(BANK_CONNECT_STEP);
    // Version 1 step 1 was Summon. Sign-in now occupies 0, so that save resumes at 2.
    expect(resolveWizardStep({ savedStep: 1, savedVersion: null, signedIn: true })).toBe(2);
  });

  test('connect opens Plaid on the first tap when signed in, and does not when signed out', () => {
    expect(bankConnectIntent(true)).toBe('open-plaid');
    expect(bankConnectIntent(false)).toBe('require-sign-in');
  });
});
