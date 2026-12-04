import type { StoredTransaction } from '@/services/finance-store';

/**
 * Client-side bank-export parsing: the privacy path. Handles the flexible column
 * names banks actually use (Date/Transaction Date, Description/Merchant/Payee,
 * Amount or Debit+Credit pairs) and never sends a byte anywhere.
 */

export type ImportPreview = {
  transactions: StoredTransaction[];
  total: number;
  duplicates: number;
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

const INFLOW_DESCRIPTION =
  /\b(payroll|salary|direct deposit|ach credit|refund|return|payment received|payment thank|automatic payment|autopay|interest paid)\b/i;
const OUTFLOW_DESCRIPTION = /\b(purchase|sale|pos debit|pos purchase|debit card|withdrawal|checkcard)\b/i;
const CARD_PAYMENT_DESCRIPTION = /\b(payment|autopay)\b/i;

function cellText(cell: ImportCell): string {
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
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
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const date = new Date(epoch.getTime() + raw * 86400000);
    return date.toISOString().slice(0, 10);
  }

  const value = cellText(raw);
  if (!value) return null;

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
    if (INFLOW_DESCRIPTION.test(sample.description)) {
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
    (sample) => sample.signed < 0 && CARD_PAYMENT_DESCRIPTION.test(sample.description)
  ).length;
  if (cardCredits > 0 && positives > negatives) return 'positive-outflow';

  return 'negative-outflow';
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
  let uncategorized = 0;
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

  for (const row of readable) {
    const signedAmount = applyAmountSign(row.rawSigned, row.direction, convention);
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

    const isExpense = signedAmount < 0;
    const guess = guessCategory(row.item);
    const cardPayment =
      signedAmount > 0 &&
      CARD_PAYMENT_DESCRIPTION.test(row.item) &&
      (convention === 'positive-outflow' || INFLOW_DIRECTION.test(row.direction));
    const isTransfer =
      cardPayment || guess?.category === 'Transfers' || guess?.subcategory === 'Transfers';
    const unconfirmedGuess = Boolean(guess && guess.confirmed !== true);
    if (isExpense && !guess && !isTransfer) uncategorized += 1;

    transactions.push({
      id,
      date: row.date,
      item: row.item,
      moneyIn: isExpense || isTransfer ? 0 : signedAmount,
      moneyOut: isExpense || isTransfer ? Math.abs(signedAmount) : 0,
      amount: isExpense || isTransfer ? -Math.abs(signedAmount) : signedAmount,
      category: isTransfer ? 'Transfers' : isExpense ? (guess?.category ?? 'Uncategorized') : 'Income',
      subcategory: isTransfer ? 'Transfers' : isExpense ? (guess?.subcategory ?? null) : null,
      type: isTransfer ? 'transfer' : isExpense ? 'expense' : 'income',
      source: 'import',
      // A keyword guess is shown, then held for review until this merchant is confirmed.
      needsReview: unconfirmedGuess || (isExpense && !guess),
    });
  }

  if (skippedRows > 0) {
    warnings.push(`${skippedRows} ${skippedRows === 1 ? 'row' : 'rows'} skipped (unreadable date or amount).`);
  }

  const dates = transactions.map((transaction) => transaction.date).sort();

  return {
    transactions,
    total: transactions.length,
    duplicates,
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
