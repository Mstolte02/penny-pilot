/**
 * Maps Plaid's personal_finance_category onto Penny's categories.
 * Detailed codes win, then the primary. Keywords are a separate fallback.
 */

export type CategoryChoice = {
  category: string;
  subcategory: string | null;
};

const choice = (category: string, subcategory: string): CategoryChoice => ({ category, subcategory });

const DETAILED: Record<string, CategoryChoice> = {
  FOOD_AND_DRINK_GROCERIES: choice('Food and dining', 'Groceries'),
  FOOD_AND_DRINK_RESTAURANT: choice('Food and dining', 'Dining out'),
  FOOD_AND_DRINK_FAST_FOOD: choice('Food and dining', 'Dining out'),
  FOOD_AND_DRINK_COFFEE: choice('Food and dining', 'Coffee / snacks'),
  FOOD_AND_DRINK_VENDING_MACHINES: choice('Food and dining', 'Coffee / snacks'),
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: choice('Food and dining', 'Dining out'),
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: choice('Food and dining', 'Dining out'),

  RENT_AND_UTILITIES_RENT: choice('Housing', 'Rent'),
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: choice('Housing', 'Utilities'),
  RENT_AND_UTILITIES_WATER: choice('Housing', 'Utilities'),
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: choice('Housing', 'Utilities'),
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: choice('Housing', 'Utilities'),
  RENT_AND_UTILITIES_TELEPHONE: choice('Housing', 'Utilities'),
  RENT_AND_UTILITIES_OTHER_UTILITIES: choice('Housing', 'Utilities'),

  TRANSPORTATION_GAS: choice('Transportation', 'Gas'),
  TRANSPORTATION_PARKING: choice('Transportation', 'Parking'),
  TRANSPORTATION_TOLLS: choice('Transportation', 'Parking'),
  TRANSPORTATION_PUBLIC_TRANSIT: choice('Transportation', 'Transit'),
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: choice('Transportation', 'Transit'),
  TRANSPORTATION_BIKES_AND_SCOOTERS: choice('Transportation', 'Transit'),
  TRANSPORTATION_OTHER_TRANSPORTATION: choice('Transportation', 'Gas'),

  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: choice('Shopping', 'Clothing'),
  GENERAL_MERCHANDISE_SUPERSTORES: choice('Shopping', 'Household'),
  GENERAL_MERCHANDISE_DISCOUNT_STORES: choice('Shopping', 'Household'),
  GENERAL_MERCHANDISE_DEPARTMENT_STORES: choice('Shopping', 'Household'),
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: choice('Shopping', 'Household'),
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: choice('Shopping', 'Amazon / online'),
  GENERAL_MERCHANDISE_ELECTRONICS: choice('Shopping', 'Amazon / online'),
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: choice('Shopping', 'Household'),
  GENERAL_MERCHANDISE_SPORTING_GOODS: choice('Shopping', 'Clothing'),
  GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS: choice('Entertainment', 'Books'),
  GENERAL_MERCHANDISE_PET_SUPPLIES: choice('Pets', 'Food'),
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: choice('Giving', 'Gifts'),
  GENERAL_MERCHANDISE_TOBACCO_AND_VAPE: choice('Shopping', 'Personal care'),
  GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE: choice('Shopping', 'Household'),

  HOME_IMPROVEMENT_FURNITURE: choice('Housing', 'Repairs'),
  HOME_IMPROVEMENT_HARDWARE: choice('Housing', 'Repairs'),
  HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE: choice('Housing', 'Repairs'),
  HOME_IMPROVEMENT_SECURITY: choice('Housing', 'Repairs'),
  HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT: choice('Housing', 'Repairs'),

  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: choice('Health', 'Prescriptions'),
  MEDICAL_PRIMARY_CARE: choice('Health', 'Medical'),
  MEDICAL_DENTAL_CARE: choice('Health', 'Dental'),
  MEDICAL_EYE_CARE: choice('Health', 'Medical'),
  MEDICAL_NURSING_CARE: choice('Health', 'Medical'),
  MEDICAL_VETERINARY_SERVICES: choice('Pets', 'Vet'),
  MEDICAL_OTHER_MEDICAL: choice('Health', 'Medical'),

  PERSONAL_CARE_HAIR_AND_BEAUTY: choice('Shopping', 'Personal care'),
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: choice('Health', 'Fitness'),
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: choice('Shopping', 'Household'),
  PERSONAL_CARE_OTHER_PERSONAL_CARE: choice('Shopping', 'Personal care'),

  ENTERTAINMENT_TV_AND_MOVIES: choice('Entertainment', 'Streaming'),
  ENTERTAINMENT_MUSIC_AND_AUDIO: choice('Entertainment', 'Streaming'),
  ENTERTAINMENT_VIDEO_GAMES: choice('Entertainment', 'Games'),
  ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS: choice('Entertainment', 'Events'),
  ENTERTAINMENT_CASINOS_AND_GAMBLING: choice('Entertainment', 'Events'),
  ENTERTAINMENT_OTHER_ENTERTAINMENT: choice('Entertainment', 'Events'),

  TRAVEL_FLIGHTS: choice('Travel', 'Flights'),
  TRAVEL_LODGING: choice('Travel', 'Hotels'),
  TRAVEL_RENTAL_CARS: choice('Travel', 'Rental car'),
  TRAVEL_OTHER_TRAVEL: choice('Travel', 'Trips'),

  LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: choice('Debt', 'Student loans'),
  LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT: choice('Debt', 'Personal loans'),
  LOAN_PAYMENTS_CAR_PAYMENT: choice('Transportation', 'Car payment'),
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: choice('Housing', 'Mortgage'),
  LOAN_PAYMENTS_OTHER_PAYMENT: choice('Debt', 'Personal loans'),

  GENERAL_SERVICES_INSURANCE: choice('Housing', 'Insurance'),
  GENERAL_SERVICES_AUTOMOTIVE: choice('Transportation', 'Maintenance'),
  GENERAL_SERVICES_CHILDCARE: choice('Kids and family', 'Childcare'),
  GENERAL_SERVICES_EDUCATION: choice('Education', 'Tuition'),
  GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING: choice('Bills', 'Services'),
  GENERAL_SERVICES_CONSULTING_AND_LEGAL: choice('Bills', 'Services'),
  GENERAL_SERVICES_POSTAGE_AND_SHIPPING: choice('Bills', 'Services'),
  GENERAL_SERVICES_STORAGE: choice('Bills', 'Services'),
  GENERAL_SERVICES_OTHER_GENERAL_SERVICES: choice('Bills', 'Services'),

  GOVERNMENT_AND_NON_PROFIT_DONATIONS: choice('Giving', 'Charity'),
  GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: choice('Taxes', 'Taxes'),
  GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES: choice('Taxes', 'Taxes'),
  GOVERNMENT_AND_NON_PROFIT_OTHER_GOVERNMENT_AND_NON_PROFIT: choice('Giving', 'Charity'),

  BANK_FEES_ATM_FEES: choice('Fees', 'Bank fees'),
  BANK_FEES_FOREIGN_TRANSACTION_FEES: choice('Fees', 'Bank fees'),
  BANK_FEES_INSUFFICIENT_FUNDS: choice('Fees', 'Bank fees'),
  BANK_FEES_INTEREST_CHARGE: choice('Fees', 'Bank fees'),
  BANK_FEES_OVERDRAFT_FEES: choice('Fees', 'Bank fees'),
  BANK_FEES_OTHER_BANK_FEES: choice('Fees', 'Bank fees'),
};

const PRIMARY: Record<string, CategoryChoice> = {
  FOOD_AND_DRINK: choice('Food and dining', 'Dining out'),
  RENT_AND_UTILITIES: choice('Housing', 'Utilities'),
  TRANSPORTATION: choice('Transportation', 'Gas'),
  GENERAL_MERCHANDISE: choice('Shopping', 'Household'),
  HOME_IMPROVEMENT: choice('Housing', 'Repairs'),
  MEDICAL: choice('Health', 'Medical'),
  PERSONAL_CARE: choice('Shopping', 'Personal care'),
  ENTERTAINMENT: choice('Entertainment', 'Events'),
  TRAVEL: choice('Travel', 'Trips'),
  LOAN_PAYMENTS: choice('Debt', 'Personal loans'),
  GENERAL_SERVICES: choice('Bills', 'Services'),
  GOVERNMENT_AND_NON_PROFIT: choice('Giving', 'Charity'),
  BANK_FEES: choice('Fees', 'Bank fees'),
};

export function mapPlaidCategory(detailed: string | null, primary: string | null): CategoryChoice | null {
  if (detailed && DETAILED[detailed]) return DETAILED[detailed];
  if (primary && PRIMARY[primary]) return PRIMARY[primary];
  return null;
}

const WEAK_CONFIDENCE = new Set(['LOW', 'VERY_LOW', 'UNKNOWN']);

export function plaidConfidenceIsWeak(confidence: string | null | undefined) {
  if (!confidence) return false;
  return WEAK_CONFIDENCE.has(confidence.toUpperCase());
}

/**
 * Plaid's category is the main signal. A weak Plaid label loses to a keyword hit.
 * A confident Plaid label, or a budget line it already matched, beats keywords.
 * Keywords still run when Plaid has nothing.
 */
export function chooseCategory(input: {
  planChoice: CategoryChoice | null;
  canonical: CategoryChoice | null;
  rules: CategoryChoice | null;
  confidence: string | null;
}): { choice: CategoryChoice; source: 'plaid' | 'rules' } | null {
  const plaid = input.planChoice ?? input.canonical;
  const weak = plaidConfidenceIsWeak(input.confidence);
  if (plaid && !(weak && input.rules)) return { choice: plaid, source: 'plaid' };
  if (input.rules) return { choice: input.rules, source: 'rules' };
  if (plaid) return { choice: plaid, source: 'plaid' };
  return null;
}

export function textForCategorization(parts: (string | null | undefined)[]) {
  return parts
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0)
    .join(' ');
}

export function counterpartiesFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const list = (payload as { counterparties?: { name?: string | null }[] }).counterparties;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (typeof item?.name === 'string' ? item.name.trim() : ''))
    .filter((name) => name.length > 0);
}

export function pfcFromPayload(payload: unknown, storedCategory?: unknown) {
  const pfc =
    payload && typeof payload === 'object'
      ? (payload as { personal_finance_category?: { primary?: string; detailed?: string; confidence_level?: string } })
          .personal_finance_category
      : null;
  const stored = Array.isArray(storedCategory)
    ? storedCategory.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    primary: pfc?.primary ?? stored[0] ?? null,
    detailed: pfc?.detailed ?? stored[1] ?? null,
    confidence: pfc?.confidence_level ?? null,
  };
}
