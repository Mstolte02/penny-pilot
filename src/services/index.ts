import {
  supabaseAppStateService,
  supabaseAuthService,
  supabaseBankSyncService,
  supabaseCategorizationService,
  supabaseConsentService,
  supabaseFinanceDataService,
  supabaseForecastService,
} from '@/services/supabase-services';

type DemoModule = typeof import('@/services/mock-finance-service');

function loadDemo(): DemoModule {
  // Local demo only. A production web or EAS build sets EXPO_PUBLIC_DATA_SOURCE
  // to supabase (and refuses to build otherwise), so this require is unused there
  // and the demo review queue is not part of that bundle.
  // The require is intentional: a static import would ship the demo queue in every build.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@/services/mock-finance-service') as DemoModule;
}

const demo = process.env.EXPO_PUBLIC_DATA_SOURCE === 'supabase' ? null : loadDemo();

export const authService = demo ? demo.mockAuthService : supabaseAuthService;
export const consentService = demo ? demo.mockConsentService : supabaseConsentService;
export const bankSyncService = demo ? demo.mockBankSyncService : supabaseBankSyncService;
export const financeDataService = demo ? demo.mockFinanceDataService : supabaseFinanceDataService;
export const categorizationService = demo
  ? demo.mockCategorizationService
  : supabaseCategorizationService;
export const forecastService = demo ? demo.mockForecastService : supabaseForecastService;
export const appStateService = demo ? demo.mockAppStateService : supabaseAppStateService;
