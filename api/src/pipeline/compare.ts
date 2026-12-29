/**
 * Claim extraction and comparison.
 *
 * Pure functions: no I/O. Advert claims (English or Arabic, Western or Arabic-Indic
 * digits) are normalised and compared with the reference details the user supplied
 * when the inspection was created.
 *
 * Normalisation:
 *  - digits: Arabic-Indic (U+0660..U+0669) and Extended Arabic-Indic (U+06F0..U+06F9)
 *    are converted to Western digits, Arabic decimal/thousands separators handled.
 *  - price: "1.29M", "1,290,000", "AED 1,290,000", "درهم ١٬٢٩٠٬٠٠٠", USD/GBP/EUR
 *    converted to AED with fixed reference rates.
 *  - size: sqft <-> sqm conversion (1 sqm = 10.7639104 sqft).
 *  - community: Arabic letter folding + token overlap.
 */

export type CurrencyCode = 'AED' | 'USD' | 'GBP' | 'EUR';
export type PricePeriod = 'sale' | 'rent';
export type SizeUnit = 'sqft' | 'sqm';

/** Indicative fixed rates used only to compare magnitudes, never for billing. */
export const CURRENCY_TO_AED: Record<CurrencyCode, number> = {
  AED: 1,
  USD: 3.6725,
  GBP: 4.65,
  EUR: 4.0,
};

export const SQFT_PER_SQM = 10.7639104;

/** Relative tolerance for price/size comparison (adverts round heavily). */
export const PRICE_TOLERANCE = 0.02;
export const SIZE_TOLERANCE = 0.02;
const PRICE_ABSOLUTE_TOLERANCE_AED = 1000;

export interface PriceClaim {
  amount: number;
  currency: CurrencyCode | null;
  period: PricePeriod | null;
  raw: string;
  confidence: number;
}

export interface SizeClaim {
  value: number;
  unit: SizeUnit;
  raw: string;
  confidence: number;
}

export interface NumberClaim {
  value: number;
  raw: string;
  confidence: number;
}

export interface TextClaim {
  value: string;
  raw: string;
  confidence: number;
}

export interface AdClaims {
  price?: PriceClaim | null;
  size?: SizeClaim | null;
  bedrooms?: NumberClaim | null;
  community?: TextClaim | null;
  permitNumber?: TextClaim | null;
  propertyType?: TextClaim | null;
}

/** The reference block from `POST /inspections` (all fields optional). */
export interface ReferenceDetails {
  price?: number | null;
  currency?: string | null;
  period?: string | null;
  propertyType?: string | null;
  community?: string | null;
  bedrooms?: number | null;
  size?: number | null;
  sizeUnit?: string | null;
  permitNumber?: string | null;
  orn?: string | null;
  brn?: string | null;
  offPlan?: boolean | null;
  channel?: string | null;
}

export type MismatchField =
  | 'price'
  | 'size'
  | 'bedrooms'
  | 'community'
  | 'permit_number';

export interface ComparisonMismatch {
  field: MismatchField;
  extractedValue: string;
  referenceValue: string;
  confidence: number;
  detail: string;
}

export interface ComparisonMatch {
  field: MismatchField;
  extractedValue: string;
  referenceValue: string;
  confidence: number;
}

export interface ComparisonSkipped {
  field: MismatchField;
  reason: string;
}

export interface ComparisonResult {
  mismatches: ComparisonMismatch[];
  matches: ComparisonMatch[];
  skipped: ComparisonSkipped[];
  checked: MismatchField[];
  /** False when the user supplied no reference details at all. */
  hasReference: boolean;
}

const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0;

/** Convert Arabic-Indic digits and separators to ASCII. */
export function toWesternDigits(input: string): string {
  return (input ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/[\u06f0-\u06f9]/g, (d) =>
      String(d.charCodeAt(0) - EXTENDED_ARABIC_INDIC_ZERO),
    )
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, ',');
}

/** Fold Arabic orthography, strip diacritics/bidi marks and lowercase. */
export function normalizeArabic(input: string): string {
  return toWesternDigits(input ?? '')
    .toLowerCase()
    .replace(/\u0640/g, '')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064a')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** Normalise free text for matching: folded, punctuation-free, single-spaced. */
export function normalizeText(input: string): string {
  return normalizeArabic(input)
    .replace(/[^\p{L}\p{N}%$£€.\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const SUFFIX_MULTIPLIERS: Array<{ pattern: RegExp; factor: number }> = [
  { pattern: /^(b|bn|billion|مليار)$/i, factor: 1_000_000_000 },
  { pattern: /^(m|mn|mm|million|مليون)$/i, factor: 1_000_000 },
  { pattern: /^(k|thousand|الف|ألف)$/i, factor: 1_000 },
];

/** Parse a numeric token such as `1,290,000`, `1.29` or `١٬٢٩٠٬٠٠٠`. */
export function parseNumericToken(token: string, suffix?: string | null): number | null {
  const cleaned = toWesternDigits(token ?? '')
    .replace(/[,\s\u00a0]/g, '')
    .replace(/[^\d.]/g, '');
  if (cleaned.length === 0) return null;
  const value = Number.parseFloat(cleaned);
  if (!Number.isFinite(value)) return null;
  let multiplier = 1;
  if (suffix) {
    const normalizedSuffix = normalizeArabic(suffix).trim();
    for (const entry of SUFFIX_MULTIPLIERS) {
      if (entry.pattern.test(normalizedSuffix)) {
        multiplier = entry.factor;
        break;
      }
    }
  }
  return value * multiplier;
}

const NUMBER_WITH_SUFFIX =
  /(\d{1,3}(?:[,\u00a0\s]\d{3})+|\d+(?:\.\d+)?)(?:\s*(k|m|b|bn|mm|million|billion|thousand|الف|ألف|مليون|مليار))?/gi;

const CURRENCY_PATTERNS: Array<{ code: CurrencyCode; pattern: RegExp }> = [
  { code: 'AED', pattern: /(?:\baed\b|د\.?\s?إ|درهم|دراهم|\bdhs?\b|\bdirhams?\b)/i },
  { code: 'USD', pattern: /(?:\busd\b|\$|دولار)/i },
  { code: 'GBP', pattern: /(?:\bgbp\b|£|\bpounds?\b|\bsterling\b|جنيه\s*استرليني)/i },
  { code: 'EUR', pattern: /(?:\beur\b|€|\beuros?\b|يورو)/i },
];

export function detectCurrency(text: string): CurrencyCode | null {
  const haystack = toWesternDigits(text ?? '');
  for (const entry of CURRENCY_PATTERNS) {
    if (entry.pattern.test(haystack)) return entry.code;
  }
  return null;
}

const SALE_PATTERN = /(?:\bfor sale\b|\bsale\b|\bselling\b|للبيع|تمليك|\bبيع\b)/i;
const RENT_PATTERN =
  /(?:\bfor rent\b|\brent\b|\brental\b|\bannual\b|\bper year\b|\bp\.?\s?a\.?\b|ايجار|إيجار|سنوي|للايجار|للإيجار)/i;

export function detectPeriod(text: string): PricePeriod | null {
  const haystack = toWesternDigits(text ?? '');
  if (RENT_PATTERN.test(haystack)) return 'rent';
  if (SALE_PATTERN.test(haystack)) return 'sale';
  return null;
}

const PRICE_KEYWORD = /(?:\bprice\b|\basking\b|\bfor sale\b|\bfor rent\b|\bper year\b|\bp\.?\s?a\.?\b|سعر|درهم|للبيع|للايجار|ايجار|إيجار|تمليك)/i;

/**
 * Extract the headline price from free text. Requires a currency, a magnitude
 * suffix, a large amount or a price keyword so that "1200 sqft" is never a price.
 */
export function parsePrice(text: string): PriceClaim | null {
  const haystack = toWesternDigits(text ?? '');
  if (haystack.trim().length === 0) return null;

  let best: {
    amount: number;
    currency: CurrencyCode | null;
    period: PricePeriod | null;
    raw: string;
    score: number;
  } | null = null;

  for (const match of haystack.matchAll(NUMBER_WITH_SUFFIX)) {
    const raw = match[0];
    const amount = parseNumericToken(match[1] ?? '', match[2] ?? null);
    if (amount === null || amount <= 0) continue;
    const index = match.index ?? 0;
    const context = `${haystack.slice(Math.max(0, index - 28), index)} ${haystack.slice(
      index + raw.length,
      index + raw.length + 28,
    )}`;
    const currency = detectCurrency(context);
    const period = detectPeriod(context);
    let score = 0;
    if (currency) score += 3;
    if (match[2]) score += 2;
    if (amount >= 100_000) score += 2;
    else if (amount >= 10_000) score += 1;
    if (PRICE_KEYWORD.test(context)) score += 1;
    if (amount < 1_000) score -= 2;
    if (best === null || score > best.score) {
      best = { amount, currency, period, raw: raw.trim(), score };
    }
  }

  if (best === null || best.score < 2) return null;
  return {
    amount: Math.round(best.amount),
    currency: best.currency,
    period: best.period,
    raw: best.raw,
    confidence: round2(clamp01(0.45 + best.score * 0.08)),
  };
}

const SQFT_PATTERN =
  /(?:sq\.?\s?ft|sqft|square\s*fe{0,2}t|square\s*foot|ft2|ft²|قدم\s*مربع|اقدام\s*مربع|أقدام\s*مربع)/i;
const SQM_PATTERN =
  /(?:sq\.?\s?m\b|sqm|square\s*met(?:er|re)s?|m2|m²|متر\s*مربع|امتار\s*مربع|أمتار\s*مربع)/i;

export function detectSizeUnit(text: string): SizeUnit | null {
  const haystack = normalizeArabic(text ?? '');
  if (SQFT_PATTERN.test(haystack)) return 'sqft';
  if (SQM_PATTERN.test(haystack)) return 'sqm';
  return null;
}

/** Extract the advertised area in sqft or sqm. */
export function parseSize(text: string): SizeClaim | null {
  const haystack = toWesternDigits(text ?? '');
  if (haystack.trim().length === 0) return null;

  for (const match of haystack.matchAll(NUMBER_WITH_SUFFIX)) {
    const raw = match[0];
    // Areas are never written with k/M suffixes, so the suffix is not applied here:
    // otherwise "120 m²" would parse as 120 million.
    const numeric = match[1] ?? '';
    const amount = parseNumericToken(numeric, null);
    if (amount === null || amount <= 0) continue;
    const index = match.index ?? 0;
    // Measure the context from the end of the number, not the end of the match: the
    // optional k/M suffix would otherwise swallow the unit ("120 m²" -> "²").
    const end = index + numeric.length;
    const context = `${haystack.slice(Math.max(0, index - 12), index)} ${haystack.slice(
      end,
      end + 14,
    )}`;
    const unit = detectSizeUnit(context);
    if (!unit) continue;
    if (amount < 50 || amount > 100_000) continue;
    return {
      value: Math.round(amount * 100) / 100,
      unit,
      raw: raw.trim(),
      confidence: 0.9,
    };
  }
  return null;
}

const ENGLISH_NUMBER_WORDS: Record<string, number> = {
  studio: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const ARABIC_NUMBER_WORDS: Array<{ pattern: RegExp; value: number }> = [
  { pattern: /ستوديو|استوديو/, value: 0 },
  { pattern: /غرفتين|غرفتان/, value: 2 },
  { pattern: /(?:غرفه|غرف)\s*واحده/, value: 1 },
  { pattern: /(?:غرفه|غرف)\s*(?:واحده|1)/, value: 1 },
  { pattern: /(?:ثلاث|ثلاثه|3)\s*(?:غرف|غرفه)/, value: 3 },
  { pattern: /(?:اربع|اربعه|4)\s*(?:غرف|غرفه)/, value: 4 },
  { pattern: /(?:خمس|خمسه|5)\s*(?:غرف|غرفه)/, value: 5 },
  { pattern: /(?:ست|سته|6)\s*(?:غرف|غرفه)/, value: 6 },
  { pattern: /(?:سبع|سبعه|7)\s*(?:غرف|غرفه)/, value: 7 },
  { pattern: /(?:ثمان|ثمانيه|8)\s*(?:غرف|غرفه)/, value: 8 },
  { pattern: /(?:تسع|تسعه|9)\s*(?:غرف|غرفه)/, value: 9 },
  { pattern: /(?:عشر|عشره|10)\s*(?:غرف|غرفه)/, value: 10 },
  { pattern: /(?:غرفه|غرف)\s*نوم/, value: 1 },
];

/** Extract the bedroom count ("2BR", "two bedroom", "غرفتين", "٣ غرف نوم"). */
export function parseBedrooms(text: string): NumberClaim | null {
  const raw = toWesternDigits(text ?? '');
  if (raw.trim().length === 0) return null;
  const folded = normalizeArabic(raw);

  const digits = /(\d{1,2})\s*(?:-\s*)?(?:bed(?:room)?s?|br\b|bdr|bhk|غرف|غرفه)/i.exec(
    folded,
  );
  if (digits) {
    const value = Number.parseInt(digits[1] ?? '', 10);
    if (Number.isFinite(value) && value >= 0 && value <= 20) {
      return { value, raw: digits[0].trim(), confidence: 0.9 };
    }
  }

  const studio = /\bstudio\b|ستوديو|استوديو/.exec(folded);
  if (studio) {
    return { value: 0, raw: studio[0], confidence: 0.9 };
  }

  for (const entry of ARABIC_NUMBER_WORDS) {
    const match = entry.pattern.exec(folded);
    if (match) {
      return { value: entry.value, raw: match[0].trim(), confidence: 0.75 };
    }
  }

  const words =
    /\b(studio|one|two|three|four|five|six|seven|eight|nine|ten)\s*[- ]?\s*(?:bed(?:room)?s?|br|bdr)\b/.exec(
      folded,
    );
  if (words) {
    const word = words[1] ?? '';
    const value = ENGLISH_NUMBER_WORDS[word];
    if (typeof value === 'number') {
      return { value, raw: words[0].trim(), confidence: 0.8 };
    }
  }

  return null;
}

const PERMIT_PATTERNS: RegExp[] = [
  /(?:permit|advert(?:isement)?|listing|dld)[^\d\n]{0,24}(\d{6,15})/i,
  /(?:رقم\s*التصريح|تصريح|ترخيص|اذن\s*اعلان|إذن\s*إعلان)[^\d\n]{0,24}(\d{6,15})/i,
];

/** Extract a permit / advertisement licence number (digits only). */
export function parsePermitNumber(text: string): TextClaim | null {
  const haystack = toWesternDigits(text ?? '');
  if (haystack.trim().length === 0) return null;
  for (const pattern of PERMIT_PATTERNS) {
    const match = pattern.exec(haystack);
    const digits = match?.[1];
    if (digits) {
      return { value: digits, raw: (match?.[0] ?? digits).trim(), confidence: 0.85 };
    }
  }
  return null;
}

/** Digits-only form of a permit number, for comparison. */
export function permitDigits(value: string): string {
  return toWesternDigits(value ?? '').replace(/\D/g, '');
}

const COMMUNITY_STOPWORDS = new Set([
  'dubai',
  'دبي',
  'uae',
  'الامارات',
  'الإمارات',
  'the',
  'in',
  'at',
  'and',
  'of',
]);

function communityTokens(value: string): string[] {
  return normalizeText(value)
    .split(/[\s\-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !COMMUNITY_STOPWORDS.has(token));
}

/** Fuzzy community name comparison (English or Arabic). */
export function matchCommunity(
  extracted: string,
  reference: string,
): { matches: boolean; score: number } {
  const a = communityTokens(extracted);
  const b = communityTokens(reference);
  if (a.length === 0 || b.length === 0) return { matches: false, score: 0 };
  const joinedA = a.join(' ');
  const joinedB = b.join(' ');
  if (joinedA === joinedB) return { matches: true, score: 1 };
  if (joinedA.includes(joinedB) || joinedB.includes(joinedA)) {
    return { matches: true, score: 0.9 };
  }
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  const score = union === 0 ? 0 : shared / union;
  return { matches: score >= 0.6, score: round2(score) };
}

/** Convert an amount in `currency` to AED. Unknown currency is treated as AED. */
export function toAed(amount: number, currency: string | null | undefined): number {
  const code = (currency ?? 'AED').toUpperCase();
  const rate = CURRENCY_TO_AED[code as CurrencyCode] ?? 1;
  return amount * rate;
}

/** Convert a size to sqft. */
export function toSqft(value: number, unit: string | null | undefined): number {
  const normalized = (unit ?? 'sqft').toLowerCase();
  if (normalized === 'sqm' || normalized === 'm2' || normalized === 'sqm2') {
    return value * SQFT_PER_SQM;
  }
  return value;
}

function groupThousands(value: number): string {
  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatAed(amount: number): string {
  return `AED ${groupThousands(amount)}`;
}

export function formatArea(value: number, unit: SizeUnit): string {
  const fixed = (Math.round(value * 10) / 10).toFixed(1);
  const [integerPart = '0', fractionPart = '0'] = fixed.split('.');
  const text =
    fractionPart === '0'
      ? groupThousands(Number(integerPart))
      : `${groupThousands(Number(integerPart))}.${fractionPart}`;
  return `${text} ${unit}`;
}

function normalizeCurrency(value: string | null | undefined): CurrencyCode {
  const upper = (value ?? 'AED').toUpperCase();
  if (upper === 'USD' || upper === 'GBP' || upper === 'EUR') return upper;
  return 'AED';
}

/**
 * Compare extracted advert claims with the user-supplied reference details.
 * Only fields that are present on both sides are compared; anything missing is
 * reported as skipped, never as a mismatch.
 */
export function compareClaims(
  claims: AdClaims,
  reference: ReferenceDetails,
): ComparisonResult {
  const mismatches: ComparisonMismatch[] = [];
  const matches: ComparisonMatch[] = [];
  const skipped: ComparisonSkipped[] = [];
  const checked: MismatchField[] = [];

  const ref = reference ?? {};
  const hasReference = Object.entries(ref).some(([, value]) => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    return true;
  });

  // ---- price -------------------------------------------------------------
  const referencePrice = typeof ref.price === 'number' && Number.isFinite(ref.price) ? ref.price : null;
  const referenceCurrency = normalizeCurrency(ref.currency);
  const priceClaim = claims.price ?? null;
  if (referencePrice === null) {
    skipped.push({ field: 'price', reason: 'No reference price supplied.' });
  } else if (!priceClaim) {
    skipped.push({ field: 'price', reason: 'No price found in the advert.' });
  } else {
    const claimCurrency = priceClaim.currency ?? referenceCurrency;
    const claimAed = toAed(priceClaim.amount, claimCurrency);
    const referenceAed = toAed(referencePrice, referenceCurrency);
    checked.push('price');
    const extractedText = formatAed(claimAed);
    const referenceText = formatAed(referenceAed);
    const difference = Math.abs(claimAed - referenceAed);
    const relative = referenceAed === 0 ? (claimAed === 0 ? 0 : 1) : difference / referenceAed;
    const withinTolerance =
      relative <= PRICE_TOLERANCE || difference <= PRICE_ABSOLUTE_TOLERANCE_AED;
    if (withinTolerance) {
      matches.push({
        field: 'price',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: priceClaim.confidence,
      });
    } else {
      mismatches.push({
        field: 'price',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: round2(clamp01(priceClaim.confidence * 0.95)),
        detail: `Advert shows ${extractedText}; the reference states ${referenceText} (${Math.round(
          relative * 100,
        )}% difference).`,
      });
    }
  }

  // ---- size --------------------------------------------------------------
  const referenceSize =
    typeof ref.size === 'number' && Number.isFinite(ref.size) ? ref.size : null;
  const referenceSizeUnit: SizeUnit =
    (ref.sizeUnit ?? 'sqft').toLowerCase() === 'sqm' ? 'sqm' : 'sqft';
  const sizeClaim = claims.size ?? null;
  if (referenceSize === null) {
    skipped.push({ field: 'size', reason: 'No reference size supplied.' });
  } else if (!sizeClaim) {
    skipped.push({ field: 'size', reason: 'No size found in the advert.' });
  } else {
    const claimSqft = toSqft(sizeClaim.value, sizeClaim.unit);
    const referenceSqft = toSqft(referenceSize, referenceSizeUnit);
    checked.push('size');
    const extractedText = formatArea(sizeClaim.value, sizeClaim.unit);
    const referenceText = formatArea(referenceSize, referenceSizeUnit);
    const relative =
      referenceSqft === 0 ? (claimSqft === 0 ? 0 : 1) : Math.abs(claimSqft - referenceSqft) / referenceSqft;
    if (relative <= SIZE_TOLERANCE) {
      matches.push({
        field: 'size',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: sizeClaim.confidence,
      });
    } else {
      mismatches.push({
        field: 'size',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: round2(clamp01(sizeClaim.confidence * 0.95)),
        detail: `Advert shows ${extractedText} (${Math.round(claimSqft)} sqft); the reference states ${referenceText} (${Math.round(
          referenceSqft,
        )} sqft).`,
      });
    }
  }

  // ---- bedrooms ----------------------------------------------------------
  const referenceBedrooms =
    typeof ref.bedrooms === 'number' && Number.isFinite(ref.bedrooms) ? ref.bedrooms : null;
  const bedroomsClaim = claims.bedrooms ?? null;
  if (referenceBedrooms === null) {
    skipped.push({ field: 'bedrooms', reason: 'No reference bedroom count supplied.' });
  } else if (!bedroomsClaim) {
    skipped.push({ field: 'bedrooms', reason: 'No bedroom count found in the advert.' });
  } else {
    checked.push('bedrooms');
    const extractedText =
      bedroomsClaim.value === 0 ? 'Studio' : `${bedroomsClaim.value} bedrooms`;
    const referenceText =
      referenceBedrooms === 0 ? 'Studio' : `${referenceBedrooms} bedrooms`;
    if (bedroomsClaim.value === referenceBedrooms) {
      matches.push({
        field: 'bedrooms',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: bedroomsClaim.confidence,
      });
    } else {
      mismatches.push({
        field: 'bedrooms',
        extractedValue: extractedText,
        referenceValue: referenceText,
        confidence: round2(clamp01(bedroomsClaim.confidence * 0.95)),
        detail: `Advert shows ${extractedText}; the reference states ${referenceText}.`,
      });
    }
  }

  // ---- community ---------------------------------------------------------
  const referenceCommunity = (ref.community ?? '').trim();
  const communityClaim = claims.community ?? null;
  if (referenceCommunity.length === 0) {
    skipped.push({ field: 'community', reason: 'No reference community supplied.' });
  } else if (!communityClaim || communityClaim.value.trim().length === 0) {
    skipped.push({ field: 'community', reason: 'No community found in the advert.' });
  } else {
    checked.push('community');
    const outcome = matchCommunity(communityClaim.value, referenceCommunity);
    if (outcome.matches) {
      matches.push({
        field: 'community',
        extractedValue: communityClaim.value,
        referenceValue: referenceCommunity,
        confidence: round2(clamp01(Math.min(communityClaim.confidence, 0.6 + outcome.score * 0.4))),
      });
    } else {
      mismatches.push({
        field: 'community',
        extractedValue: communityClaim.value,
        referenceValue: referenceCommunity,
        confidence: round2(clamp01(communityClaim.confidence * 0.7)),
        detail: `Advert shows "${communityClaim.value}"; the reference states "${referenceCommunity}".`,
      });
    }
  }

  // ---- permit number -----------------------------------------------------
  const referencePermit = permitDigits(ref.permitNumber ?? '');
  const permitClaim = claims.permitNumber ?? null;
  if (referencePermit.length === 0) {
    skipped.push({ field: 'permit_number', reason: 'No reference permit number supplied.' });
  } else if (!permitClaim) {
    skipped.push({ field: 'permit_number', reason: 'No permit number found in the advert.' });
  } else {
    checked.push('permit_number');
    const claimDigits = permitDigits(permitClaim.value);
    if (claimDigits === referencePermit) {
      matches.push({
        field: 'permit_number',
        extractedValue: claimDigits,
        referenceValue: referencePermit,
        confidence: permitClaim.confidence,
      });
    } else {
      mismatches.push({
        field: 'permit_number',
        extractedValue: claimDigits,
        referenceValue: referencePermit,
        confidence: round2(clamp01(permitClaim.confidence * 0.9)),
        detail: `Advert shows permit ${claimDigits}; the reference states ${referencePermit}.`,
      });
    }
  }

  return { mismatches, matches, skipped, checked, hasReference };
}

function bestByConfidence<T extends { confidence: number }>(values: T[]): T | null {
  let best: T | null = null;
  for (const value of values) {
    if (best === null || value.confidence > best.confidence) best = value;
  }
  return best;
}

/**
 * Deterministically extract claims from the extracted text (English + Arabic).
 * Used as a fallback/verification for the model's structured claim output.
 */
export function extractClaims(texts: Array<string | null | undefined>): AdClaims {
  const documents = texts
    .map((text) => (typeof text === 'string' ? text : ''))
    .filter((text) => text.trim().length > 0);

  const prices = documents
    .map((text) => parsePrice(text))
    .filter((claim): claim is PriceClaim => claim !== null);
  const sizes = documents
    .map((text) => parseSize(text))
    .filter((claim): claim is SizeClaim => claim !== null);
  const bedrooms = documents
    .map((text) => parseBedrooms(text))
    .filter((claim): claim is NumberClaim => claim !== null);
  const permits = documents
    .map((text) => parsePermitNumber(text))
    .filter((claim): claim is TextClaim => claim !== null);

  return {
    price: bestByConfidence(prices),
    size: bestByConfidence(sizes),
    bedrooms: bestByConfidence(bedrooms),
    permitNumber: bestByConfidence(permits),
    community: null,
    propertyType: null,
  };
}

/** Merge model-supplied claims with deterministic ones, preferring the model. */
export function mergeClaims(primary: AdClaims, fallback: AdClaims): AdClaims {
  return {
    price: primary.price ?? fallback.price ?? null,
    size: primary.size ?? fallback.size ?? null,
    bedrooms: primary.bedrooms ?? fallback.bedrooms ?? null,
    community: primary.community ?? fallback.community ?? null,
    permitNumber: primary.permitNumber ?? fallback.permitNumber ?? null,
    propertyType: primary.propertyType ?? fallback.propertyType ?? null,
  };
}
