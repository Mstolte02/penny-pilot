import {
  nhostAppStateService,
  nhostAuthService,
  nhostBankSyncService,
  nhostCategorizationService,
  nhostConsentService,
  nhostFinanceDataService,
  nhostForecastService,
} from '@/services/nhost-services';

type DemoModule = typeof import('@/services/mock-finance-service');

function loadDemo(): DemoModule {
  // Local demo only. Production web and EAS builds require EXPO_PUBLIC_DATA_SOURCE=nhost,
  // so this require is unused there and the demo review queue stays out of that bundle.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@/services/mock-finance-service') as DemoModule;
}

const demo = process.env.EXPO_PUBLIC_DATA_SOURCE === 'nhost' ? null : loadDemo();

export const authService = demo ? demo.mockAuthService : nhostAuthService;
export const consentService = demo ? demo.mockConsentService : nhostConsentService;
export const bankSyncService = demo ? demo.mockBankSyncService : nhostBankSyncService;
export const financeDataService = demo ? demo.mockFinanceDataService : nhostFinanceDataService;
export const categorizationService = demo ? demo.mockCategorizationService : nhostCategorizationService;
export const forecastService = demo ? demo.mockForecastService : nhostForecastService;
export const appStateService = demo ? demo.mockAppStateService : nhostAppStateService;
