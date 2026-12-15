import type { StoredTransaction } from '@/services/finance-store';
import { dropRowsAlreadyPresent } from '@/services/import-dedupe';

/**
 * Client-side bank-export parsing: the privacy path. Handles the flexible column
 * names banks actually use (Date/Transaction Date, Description/Merchant/Payee,
 * Amount or Debit+Credit pairs) and never sends a byte anywhere.
 */

export type ImportPreview = {
  transactions: StoredTransaction[];
  total: number;
  /** Rows skipped because an earlier import already has them. */
  duplicates: number;
  /** Rows skipped because a linked bank already has them ("12 already in your bank feed"). */
  alreadyInBank: number;
  /** Card statement, bank account, or not sure. Decides what money in means. */
  accountKind: AccountKind;
  uncategorized: number;
  dateRange: { from: string; to: string } | null;
  warnings: string[];
};

export type ImportCell = string | number | boolean | Date | null | undefined;

/** RFC-4180-ish CSV parsing: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      field = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }

  row.push(field);
  if (row.some((value) => value.trim() !== '')) rows.push(row);

  return rows;
}

type ColumnMap = {
  date: number;
  description: number;
  amount?: number;
  debit?: number;
  credit?: number;
  direction?: number;
};

const DATE_HEADERS = /^(date|transaction date|trans\.? date|posted date|post date|posting date)$/i;
const DESCRIPTION_HEADERS = /^(description|merchant|merchant name|name|payee|memo|original description)$/i;
const WEAK_DESCRIPTION_HEADERS = /^(details|detail|transaction|transaction details)$/i;
const AMOUNT_HEADERS = /^(amount|transaction amount|net|value)$/i;
const DEBIT_HEADERS = /^(debit|money out|withdrawal|withdrawals|outflow|spent)$/i;
const CREDIT_HEADERS = /^(credit|money in|deposit|deposits|inflow|received)$/i;
const DIRECTION_HEADERS = /^(details|type|transaction type|debit\/credit|credit\/debit)$/i;
const DIRECTION_VALUES =
  /^(debit|credit|sale|purchase|payment|return|refund|fee|adjustment|charge|withdrawal|debit_card|ach_debit|ach_credit|misc_debit|quickpay_debit|acct_xfer|atm|check)$/i;

/** Money leaving the account, from a Type/Details column (Chase "Sale", bank "Debit"). */
const OUTFLOW_DIRECTION = /^(debit|sale|purchase|fee|withdrawal|charge|pos|atm|check|misc_debit|quickpay_debit|ach_debit)/i;
/** Money entering the account (Chase "Payment", bank "Credit", a refund). */
const INFLOW_DIRECTION = /^(credit|payment|return|refund|deposit|ach_credit)/i;

export type AmountConvention = 'negative-outflow' | 'positive-outflow';

export type ImportCategoryGuess = {
  category: string;
  subcategory: string | null;
  /** True only when the user already confirmed this merchant. Keyword guesses are false. */
  confirmed?: boolean;
};

// "Autopay" and "automatic payment" are not here: a checking file shows the same words
// on the money going OUT to the card ("CAPITAL ONE AUTOPAY PYMT"), so they cannot vote.
const INFLOW_DESCRIPTION =
  /\b(payroll|salary|direct deposit|ach credit|refund|return|payment received|payment thank|thank you|interest paid)\b/i;
const OUTFLOW_DESCRIPTION = /\b(purchase|sale|pos debit|pos purchase|debit card|withdrawal|checkcard)\b/i;
/** Payment words on a card statement. Money in with these words is a card payment (a transfer). */
const CARD_PAYMENT_DESCRIPTION = /\b(payment|pymt|pmt|autopay|auto pay)\b/i;
/** Wording only a card statement uses for a payment it received. */
const CARD_PAYMENT_RECEIVED = /\b(payment\W*thank|thank you|payment received|pymt received)\b/i;
/** Checking-side text that can only be a payment to a credit card. */
const CARD_PAYMENT_OUT =
  /\b(credit\s*(crd|card)|crcardpmt|crd\s*(autopay|epay|e-pay|pmt|payment)|cardmember\s*serv|card\s*services|payment\s+to\s+\w+\s+card|chase\s+card)\b/i;
/** Card issuers paid from checking. Probably a card payment, but the person confirms it. */
const CARD_ISSUER_PAYMENT =
  /\b(discover|amex|american express|capital one|citi|citicard|citicards|apple\s*card|applecard|gs bank|synchrony|syf|barclaycard|barclays)\b.*\b(e-?payment|epay|autopay|auto pay|auto-pmt|pymt|pmt|payment)\b/i;
/** Issuers also lend. A loan, mortgage or insurance payment is a bill, not a card payment. */
const NOT_A_CARD_PAYMENT = /\b(loan|loans|mortgage|mtg|lease|insurance|ins|p&c|student)\b/i;
/** Money between the person's own accounts. */
const OWN_TRANSFER =
  /\b(transfer\s+(to|from)\s+(savings|checking|sav|chk|share|money market|brokerage)|online transfer\s+(to|from)|internal transfer|acct xfer|account transfer|xfer\s+(to|from)\s+(sav|chk|savings|checking))\b/i;
/** Money back from a merchant. A tax refund is income, the way Plaid files it. */
const REFUND_DESCRIPTION = /\b(refund|return|returned|reversal|statement credit|merchandise credit|price adjustment)\b/i;
const TAX_REFUND = /\b(tax ref|tax refund|irs treas|state tax)\b/i;
const PAYCHECK_DESCRIPTION = /\b(payroll|salary|direct deposit|dir dep)\b/i;
const CARD_HEADER = /\b(card|cardmember|cardholder)\b/i;
const CHECKING_HEADER = /\b(balance|running bal|check\s*(number|no\.?|#)|check or slip|slip\s*#)/i;
const CARD_DIRECTION = /^(sale|return)$/i;
const CHECKING_DIRECTION = /^(ach_debit|ach_credit|debit_card|check|atm|quickpay_debit|misc_debit|acct_xfer|dslip)$/i;

/** A local YYYY-MM-DD from a calendar date, with no time zone math. */
function ymd(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Excel stores a date as days since 1899-12-30 (the 1900 leap-year bug included).
 * The day count is calendar math only, so it is done in UTC and read back in UTC:
 * no local offset can move it. The time part of the serial is dropped.
 */
function excelSerialToDate(serial: number) {
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return ymd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * A Date from a spreadsheet reader. toISOString() moved these a day back east of
 * UTC. A reader gives either UTC midnight or local midnight; local midnight can be
 * a few minutes early because of old time zone rules (23:59:43 the day before).
 */
function dateCellToDate(date: Date) {
  if (Number.isNaN(date.getTime())) return null;
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return ymd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  const local = date.getHours() >= 23 ? new Date(date.getTime() + 3600000) : date;
  return ymd(local.getFullYear(), local.getMonth() + 1, local.getDate());
}

function isExcelSerial(value: number) {
  return value > 20000 && value < 80000;
}

function cellText(cell: ImportCell): string {
  if (cell instanceof Date) return dateCellToDate(cell) ?? '';
  return String(cell ?? '').trim();
}

function sampleColumn(rows: ImportCell[][], index: number) {
  return rows.map((row) => cellText(row[index])).filter(Boolean);
}

function ratio(values: string[], predicate: (value: string) => boolean) {
  if (values.length === 0) return 0;
  return values.filter(predicate).length / values.length;
}

function looksLikeDate(value: string) {
  return normalizeDate(value) !== null;
}

function looksLikeMoney(value: string) {
  return parseMoney(value) !== null;
}

function columnScore(
  header: string[],
  sampleRows: ImportCell[][],
  index: number,
  headerPattern: RegExp,
  samplePredicate: (value: string) => boolean
) {
  const heading = cellText(header[index]);
  const values = sampleColumn(sampleRows, index);
  return (headerPattern.test(heading) ? 4 : 0) + ratio(values, samplePredicate) * 6;
}

function bestColumn(
  header: string[],
  sampleRows: ImportCell[][],
  headerPattern: RegExp,
  samplePredicate: (value: string) => boolean,
  minScore = 4,
  requireHeader = false
) {
  let best = { index: -1, score: 0 };
  for (let index = 0; index < header.length; index += 1) {
    if (requireHeader && !headerPattern.test(cellText(header[index]))) continue;
    const score = columnScore(header, sampleRows, index, headerPattern, samplePredicate);
    if (score > best.score) best = { index, score };
  }
  return best.score >= minScore ? best.index : -1;
}

function bestDescriptionColumn(header: string[], sampleRows: ImportCell[][]) {
  let best = { index: -1, score: 0 };
  for (let index = 0; index < header.length; index += 1) {
    const heading = cellText(header[index]);
    const values = sampleColumn(sampleRows, index);
    const avgLength =
      values.reduce((sum, value) => sum + value.length, 0) / Math.max(values.length, 1);
    const hasLetters = ratio(values, (value) => /[a-z]/i.test(value));
    const typeLike = ratio(values, (value) => DIRECTION_VALUES.test(value));
    const uniqueRatio = values.length > 0 ? new Set(values.map((value) => value.toLowerCase())).size / values.length : 0;
    let score = 0;
    if (DESCRIPTION_HEADERS.test(heading)) score += 8;
    if (WEAK_DESCRIPTION_HEADERS.test(heading)) score += 2;
    score += Math.min(avgLength / 8, 4);
    score += hasLetters * 3;
    score += uniqueRatio * 2;
    score -= typeLike * 9;
    if (DATE_HEADERS.test(heading) || AMOUNT_HEADERS.test(heading) || DEBIT_HEADERS.test(heading) || CREDIT_HEADERS.test(heading)) {
      score -= 8;
    }
    if (score > best.score) best = { index, score };
  }
  return best.score >= 5 ? best.index : -1;
}

function mapColumns(header: string[], sampleRows: ImportCell[][]): ColumnMap | null {
  const date = bestColumn(header, sampleRows, DATE_HEADERS, looksLikeDate);
  const description = bestDescriptionColumn(header, sampleRows);
  // An amount column needs an amount header. Otherwise a Debit column full of
  // numbers wins on sample shape and the debit/credit pair is ignored.
  const amount = bestColumn(header, sampleRows, AMOUNT_HEADERS, looksLikeMoney, 4, true);
  const debit = bestColumn(header, sampleRows, DEBIT_HEADERS, looksLikeMoney);
  const credit = bestColumn(header, sampleRows, CREDIT_HEADERS, looksLikeMoney);
  const direction = bestColumn(header, sampleRows, DIRECTION_HEADERS, (value) => DIRECTION_VALUES.test(value), 5);

  if (date === -1 || description === -1) return null;
  if (amount === -1 && debit === -1 && credit === -1) return null;

  return {
    date,
    description,
    amount: amount === -1 ? undefined : amount,
    debit: debit === -1 ? undefined : debit,
    credit: credit === -1 ? undefined : credit,
    direction: direction === -1 ? undefined : direction,
  };
}

/** Normalizes common bank date formats to YYYY-MM-DD; returns null when unreadable. */
function normalizeDate(raw: ImportCell): string | null {
  if (raw instanceof Date) return dateCellToDate(raw);
  if (typeof raw === 'number') return isExcelSerial(raw) ? excelSerialToDate(raw) : null;

  const value = cellText(raw);
  if (!value) return null;

  // A date column formatted as "General" in Excel arrives as its serial, e.g. "46024".
  const serial = value.match(/^\d{5}(\.\d+)?$/);
  if (serial) return isExcelSerial(Number(value)) ? excelSerialToDate(Number(value)) : null;

  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }

  const us = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (us) {
    const year = us[3].length === 2 ? `20${us[3]}` : us[3];
    return `${year}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
      parsed.getDate()
    ).padStart(2, '0')}`;
  }

  return null;
}

/**
 * Single-amount files do not agree on sign. Checking exports usually use negatives
 * for purchases. Card exports (Chase, Amex) use positives for purchases and negatives
 * for payments. Debit/credit columns are already unambiguous and skip this.
 */
export function inferAmountConvention(
  samples: { signed: number; description: string; direction: string }[]
): AmountConvention {
  let positiveOut = 0;
  let negativeOut = 0;

  for (const sample of samples) {
    if (!sample.signed) continue;
    if (OUTFLOW_DIRECTION.test(sample.direction)) {
      if (sample.signed > 0) positiveOut += 2;
      else negativeOut += 2;
    } else if (INFLOW_DIRECTION.test(sample.direction)) {
      if (sample.signed < 0) positiveOut += 2;
      else negativeOut += 2;
    }
    if (CARD_PAYMENT_OUT.test(sample.description)) {
      // Only a checking account pays a card, so this row is money out.
      if (sample.signed > 0) positiveOut += 2;
      else negativeOut += 2;
    } else if (INFLOW_DESCRIPTION.test(sample.description)) {
      if (sample.signed < 0) positiveOut += 2;
      else negativeOut += 2;
    } else if (OUTFLOW_DESCRIPTION.test(sample.description)) {
      if (sample.signed > 0) positiveOut += 1;
      else negativeOut += 1;
    }
  }

  if (positiveOut > negativeOut) return 'positive-outflow';
  if (negativeOut > positiveOut) return 'negative-outflow';

  // No labels. A card file is mostly positive charges plus at least one negative payment.
  const positives = samples.filter((sample) => sample.signed > 0).length;
  const negatives = samples.filter((sample) => sample.signed < 0).length;
  const cardCredits = samples.filter(
    (sample) =>
      sample.signed < 0 &&
      CARD_PAYMENT_DESCRIPTION.test(sample.description) &&
      !CARD_PAYMENT_OUT.test(sample.description) &&
      !CARD_ISSUER_PAYMENT.test(sample.description)
  ).length;
  if (cardCredits > 0 && positives > negatives) return 'positive-outflow';

  return 'negative-outflow';
}

export type AccountKind = 'card' | 'checking' | 'unknown';

/**
 * Card statement or bank (checking/savings) export. Money in means different things:
 * on a card it is a payment or a refund, never pay. Only clear signals count, and a
 * tie is 'unknown', which sends money in that has no clear meaning to review.
 * Rows are already signed from the account's view (money in is positive).
 */
export function inferAccountKind(
  header: string[],
  rows: { signed: number; description: string; direction: string }[],
  convention: AmountConvention
): AccountKind {
  let card = 0;
  let checking = 0;

  if (header.some((cell) => CARD_HEADER.test(cell))) card += 3;
  if (header.some((cell) => CHECKING_HEADER.test(cell))) checking += 3;
  if (convention === 'positive-outflow') card += 3;
  if (rows.some((row) => CARD_DIRECTION.test(row.direction))) card += 2;
  if (rows.some((row) => CHECKING_DIRECTION.test(row.direction))) checking += 2;
  if (rows.some((row) => row.signed > 0 && CARD_PAYMENT_RECEIVED.test(row.description))) card += 3;
  if (rows.some((row) => row.signed > 0 && PAYCHECK_DESCRIPTION.test(row.description))) checking += 2;
  if (rows.some((row) => row.signed < 0 && isCardPaymentOut(row.description) !== 'no')) checking += 3;

  if (card >= 3 && card > checking) return 'card';
  if (checking >= 2 && checking > card) return 'checking';
  return 'unknown';
}

/** 'sure' for text that can only be a card payment, 'likely' for an issuer name plus a payment word. */
function isCardPaymentOut(description: string): 'sure' | 'likely' | 'no' {
  if (NOT_A_CARD_PAYMENT.test(description)) return 'no';
  if (CARD_PAYMENT_OUT.test(description)) return 'sure';
  if (CARD_ISSUER_PAYMENT.test(description)) return 'likely';
  return 'no';
}

type RowMeaning =
  | { kind: 'transfer'; review: boolean }
  | { kind: 'refund' }
  | { kind: 'income'; review: boolean }
  | { kind: 'expense' };

/**
 * What one row means for the budget. Mirrors the bank (Plaid) path:
 *  - a card payment, or money between the person's own accounts, is a transfer on
 *    both sides (the card statement and the checking account), so card purchases
 *    are not counted twice;
 *  - money back from a merchant is a refund: spending in reverse, not income;
 *  - only clear pay-type money in is income.
 * When the meaning is a guess, the row goes on the review radar.
 */
function rowMeaning(
  signedAmount: number,
  item: string,
  accountKind: AccountKind,
  guess: ImportCategoryGuess | null
): RowMeaning {
  const guessIsTransfer = guess?.category === 'Transfers' || guess?.subcategory === 'Transfers';
  const confirmed = guess?.confirmed === true;

  if (signedAmount < 0) {
    if (accountKind !== 'card') {
      const cardPayment = isCardPaymentOut(item);
      if (cardPayment === 'sure') return { kind: 'transfer', review: false };
      if (cardPayment === 'likely') return { kind: 'transfer', review: !(confirmed && guessIsTransfer) };
    }
    if (OWN_TRANSFER.test(item)) return { kind: 'transfer', review: !(confirmed && guessIsTransfer) };
    if (guessIsTransfer) return { kind: 'transfer', review: !confirmed };
    return { kind: 'expense' };
  }

  // Money in.
  if (accountKind === 'card') {
    if (CARD_PAYMENT_DESCRIPTION.test(item) || CARD_PAYMENT_RECEIVED.test(item)) {
      return { kind: 'transfer', review: false };
    }
    // Returns, statement credits, a merchant's money back: never pay on a card.
    return { kind: 'refund' };
  }
  if (CARD_PAYMENT_RECEIVED.test(item)) return { kind: 'transfer', review: false };
  if (OWN_TRANSFER.test(item)) return { kind: 'transfer', review: !(confirmed && guessIsTransfer) };
  if (guessIsTransfer) return { kind: 'transfer', review: !confirmed };
  if (REFUND_DESCRIPTION.test(item) && !TAX_REFUND.test(item)) return { kind: 'refund' };
  // Money back under a spending category ("KROGER" +12) is a refund, the way Plaid files it.
  if (guess && guess.category !== 'Income') return { kind: 'refund' };
  if (guess?.category === 'Income') return { kind: 'income', review: !confirmed };
  // No clue what this deposit is. In a known checking file it is most likely pay.
  return { kind: 'income', review: accountKind !== 'checking' };
}

function applyAmountSign(signed: number, direction: string, convention: AmountConvention): number {
  if (OUTFLOW_DIRECTION.test(direction)) return -Math.abs(signed);
  if (INFLOW_DIRECTION.test(direction)) return Math.abs(signed);
  if (convention === 'positive-outflow') return -signed;
  return signed;
}

function parseMoney(raw: ImportCell): number | null {
  if (typeof raw === 'number') return raw;
  const value = cellText(raw);
  if (!value) return null;
  const negativeParens = /^\(.*\)$/.test(value);
  const cleaned = value.replace(/[()$,\s]/g, '');
  if (!cleaned || cleaned === '-') return null;
  const parsed = Number(cleaned);
  if (Number.isNaN(parsed)) return null;
  return negativeParens ? -Math.abs(parsed) : parsed;
}

function findHeaderRow(rows: ImportCell[][]) {
  let best = { index: -1, score: 0 };
  const scanLimit = Math.min(rows.length, 15);

  for (let index = 0; index < scanLimit; index += 1) {
    const row = rows[index].map(cellText);
    const sampleRows = rows.slice(index + 1, index + 16);
    const hasDate = bestColumn(row, sampleRows, DATE_HEADERS, looksLikeDate) !== -1;
    const hasDescription = bestDescriptionColumn(row, sampleRows) !== -1;
    const hasAmount =
      bestColumn(row, sampleRows, AMOUNT_HEADERS, looksLikeMoney) !== -1 ||
      bestColumn(row, sampleRows, DEBIT_HEADERS, looksLikeMoney) !== -1 ||
      bestColumn(row, sampleRows, CREDIT_HEADERS, looksLikeMoney) !== -1;
    const knownHeaders = row.filter((cell) =>
      DATE_HEADERS.test(cell) ||
      DESCRIPTION_HEADERS.test(cell) ||
      WEAK_DESCRIPTION_HEADERS.test(cell) ||
      AMOUNT_HEADERS.test(cell) ||
      DEBIT_HEADERS.test(cell) ||
      CREDIT_HEADERS.test(cell) ||
      DIRECTION_HEADERS.test(cell)
    ).length;
    const score = knownHeaders + (hasDate ? 4 : 0) + (hasDescription ? 4 : 0) + (hasAmount ? 4 : 0);
    if (score > best.score) best = { index, score };
  }

  return best.score >= 8 ? best.index : -1;
}

function normalizeMerchantName(raw: string) {
  return raw
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
    .replace(/\b\d{5,}\b/g, ' ')
    .replace(/\b(PPD ID|WEB ID|transaction#):?\s*\S+/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Stable id from row content so re-importing the same file skips duplicates. */
function rowId(date: string, item: string, amount: number, occurrence: number) {
  const raw = `${date}|${item.toLowerCase()}|${amount.toFixed(2)}|${occurrence}`;
  let hash = 0;
  for (let index = 0; index < raw.length; index += 1) {
    hash = (hash * 31 + raw.charCodeAt(index)) | 0;
  }
  return `import-${Math.abs(hash).toString(36)}`;
}

export function buildImportPreviewFromRows(
  rawRows: ImportCell[][],
  existing: StoredTransaction[],
  guessCategory: (item: string) => ImportCategoryGuess | null
): ImportPreview | { error: string } {
  const headerIndex = findHeaderRow(rawRows);
  const rows = headerIndex === -1 ? rawRows : rawRows.slice(headerIndex);
  if (rows.length < 2) {
    return { error: 'That file looks empty. It needs a header row and at least one transaction.' };
  }

  const header = rows[0].map(cellText);
  const sampleRows = rows.slice(1, 21);
  const columns = mapColumns(header, sampleRows);
  if (!columns) {
    return {
      error:
        "Couldn't find the right columns. Penny needs a date, a description or merchant, and an amount (or debit/credit columns).",
    };
  }

  const existingIds = new Set(existing.map((transaction) => transaction.id));
  const warnings: string[] = [];
  const transactions: StoredTransaction[] = [];
  const occurrences = new Map<string, number>();
  let duplicates = 0;
  let skippedRows = 0;

  const readable: {
    date: string;
    item: string;
    rawSigned: number;
    direction: string;
  }[] = [];

  for (const row of rows.slice(1)) {
    const date = normalizeDate(row[columns.date]);
    const item = normalizeMerchantName(cellText(row[columns.description]));
    if (!date || !item) {
      skippedRows += 1;
      continue;
    }

    // Debit/credit pairs are unambiguous. A single amount column is signed below,
    // after the file's convention is known. Parentheses count as negative.
    let rawSigned: number | null = null;
    if (columns.amount !== undefined) {
      rawSigned = parseMoney(row[columns.amount]);
    } else {
      const debit = columns.debit !== undefined ? parseMoney(row[columns.debit]) : null;
      const credit = columns.credit !== undefined ? parseMoney(row[columns.credit]) : null;
      if (debit !== null && debit !== 0) rawSigned = -Math.abs(debit);
      else if (credit !== null && credit !== 0) rawSigned = Math.abs(credit);
    }
    if (rawSigned === null || rawSigned === 0) {
      skippedRows += 1;
      continue;
    }

    readable.push({
      date,
      item,
      rawSigned,
      direction: columns.direction !== undefined ? cellText(row[columns.direction]) : '',
    });
  }

  const convention =
    columns.amount === undefined
      ? 'negative-outflow'
      : inferAmountConvention(
          readable.map((row) => ({
            signed: row.rawSigned,
            description: row.item,
            direction: row.direction,
          }))
        );
  if (convention === 'positive-outflow') {
    warnings.push(
      'This file uses positive amounts for purchases (the way card exports from Chase and Amex do). Penny treated those as spending.'
    );
  }

  const signed = readable.map((row) => ({
    ...row,
    signedAmount: applyAmountSign(row.rawSigned, row.direction, convention),
  }));
  const accountKind = inferAccountKind(
    header,
    signed.map((row) => ({ signed: row.signedAmount, description: row.item, direction: row.direction })),
    convention
  );

  for (const row of signed) {
    const { signedAmount } = row;
    if (signedAmount === 0) {
      skippedRows += 1;
      continue;
    }

    const occurrenceKey = `${row.date}|${row.item.toLowerCase()}|${signedAmount.toFixed(2)}`;
    const occurrence = occurrences.get(occurrenceKey) ?? 0;
    occurrences.set(occurrenceKey, occurrence + 1);
    const id = rowId(row.date, row.item, signedAmount, occurrence);

    if (existingIds.has(id)) {
      duplicates += 1;
      continue;
    }

    const guess = guessCategory(row.item);
    const meaning = rowMeaning(signedAmount, row.item, accountKind, guess);
    const amount = Math.abs(signedAmount);
    const outflow = signedAmount < 0;
    const unconfirmedGuess = Boolean(guess && guess.confirmed !== true);
    // A spending category for an expense or a refund: never a Transfers or Income guess.
    const spendGuess =
      guess && guess.category !== 'Income' && guess.category !== 'Transfers' && guess.subcategory !== 'Transfers'
        ? guess
        : null;

    let entry: Pick<
      StoredTransaction,
      'moneyIn' | 'moneyOut' | 'amount' | 'category' | 'subcategory' | 'type' | 'needsReview'
    >;
    if (meaning.kind === 'transfer') {
      // Direction is kept, the way the bank path keeps it. Transfers never count as spending.
      entry = {
        moneyIn: outflow ? 0 : amount,
        moneyOut: outflow ? amount : 0,
        amount: outflow ? -amount : amount,
        category: 'Transfers',
        subcategory: 'Transfers',
        type: 'transfer',
        needsReview: meaning.review,
      };
    } else if (meaning.kind === 'refund') {
      // Spending in reverse: negative money out lowers the category's spend (as bank-feed.ts does).
      entry = {
        moneyIn: 0,
        moneyOut: -amount,
        amount,
        category: spendGuess?.category ?? 'Uncategorized',
        subcategory: spendGuess?.subcategory ?? null,
        type: 'expense',
        needsReview: spendGuess?.confirmed !== true,
      };
    } else if (meaning.kind === 'income') {
      entry = {
        moneyIn: amount,
        moneyOut: 0,
        amount,
        category: 'Income',
        subcategory: null,
        type: 'income',
        needsReview: meaning.review,
      };
    } else {
      entry = {
        moneyIn: 0,
        moneyOut: amount,
        amount: -amount,
        category: guess?.category ?? 'Uncategorized',
        subcategory: guess?.subcategory ?? null,
        type: 'expense',
        // A keyword guess is shown, then held for review until this merchant is confirmed.
        needsReview: unconfirmedGuess || !guess,
      };
    }

    transactions.push({ id, date: row.date, item: row.item, source: 'import', ...entry });
  }

  if (skippedRows > 0) {
    warnings.push(`${skippedRows} ${skippedRows === 1 ? 'row' : 'rows'} skipped (unreadable date or amount).`);
  }

  // Rows a linked bank or an earlier import already has. The bank copy wins.
  const present = dropRowsAlreadyPresent(transactions, existing);
  const kept = present.kept;
  duplicates += present.alreadyImported;
  if (present.alreadyInBank > 0) {
    warnings.push(
      `${present.alreadyInBank} ${present.alreadyInBank === 1 ? 'row is' : 'rows are'} already in your bank feed. Penny kept the bank's copy.`
    );
  }
  const uncategorized = kept.filter(
    (transaction) => transaction.type === 'expense' && transaction.category === 'Uncategorized'
  ).length;

  const dates = kept.map((transaction) => transaction.date).sort();

  return {
    transactions: kept,
    total: kept.length,
    duplicates,
    alreadyInBank: present.alreadyInBank,
    accountKind,
    uncategorized,
    dateRange: dates.length > 0 ? { from: dates[0], to: dates[dates.length - 1] } : null,
    warnings,
  };
}

export function buildImportPreview(
  csvText: string,
  existing: StoredTransaction[],
  guessCategory: (item: string) => ImportCategoryGuess | null
): ImportPreview | { error: string } {
  return buildImportPreviewFromRows(parseCsv(csvText), existing, guessCategory);
}
