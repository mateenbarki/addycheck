import { describe, expect, it } from 'vitest';

import {
  compareClaims,
  detectCurrency,
  detectPeriod,
  extractClaims,
  matchCommunity,
  normalizeText,
  parseBedrooms,
  parsePrice,
  parseSize,
  permitDigits,
  toAed,
  toSqft,
  toWesternDigits,
  type AdClaims,
  type ReferenceDetails,
} from '../src/pipeline/compare.js';

describe('digit and text normalisation', () => {
  it('converts Arabic-Indic digits and separators', () => {
    expect(toWesternDigits('١٬٢٩٠٬٠٠٠')).toBe('1,290,000');
    expect(toWesternDigits('١٢٠٫٥')).toBe('120.5');
    expect(toWesternDigits('۱۲۳')).toBe('123');
  });

  it('folds Arabic orthography and punctuation', () => {
    expect(normalizeText('شقة  في  دبي')).toBe('شقه في دبي');
    expect(normalizeText('Marina  Towers!!')).toBe('marina towers');
  });
});

describe('price extraction', () => {
  it('reads an English price with a currency', () => {
    const claim = parsePrice('Price: AED 1,290,000 for sale');
    expect(claim).not.toBeNull();
    expect(claim?.amount).toBe(1_290_000);
    expect(claim?.currency).toBe('AED');
    expect(claim?.period).toBe('sale');
  });

  it('reads a shorthand price with a million suffix', () => {
    expect(parsePrice('Asking 1.29M AED')?.amount).toBe(1_290_000);
    expect(parsePrice('AED 550K')?.amount).toBe(550_000);
  });

  it('reads an Arabic price with Arabic-Indic digits', () => {
    const claim = parsePrice('السعر ١٬٢٩٠٬٠٠٠ درهم');
    expect(claim?.amount).toBe(1_290_000);
    expect(claim?.currency).toBe('AED');
  });

  it('detects other currencies', () => {
    expect(detectCurrency('USD 350,000')).toBe('USD');
    expect(detectCurrency('£750,000')).toBe('GBP');
    expect(detectCurrency('€820,000')).toBe('EUR');
    expect(detectCurrency('دولار ٣٥٠٠٠٠')).toBe('USD');
  });

  it('detects rent versus sale', () => {
    expect(detectPeriod('Annual rent AED 120,000')).toBe('rent');
    expect(detectPeriod('إيجار سنوي ١٢٠٠٠٠ درهم')).toBe('rent');
    expect(detectPeriod('For sale AED 1,290,000')).toBe('sale');
  });

  it('never treats a bare area as a price', () => {
    expect(parsePrice('1200 sqft apartment')).toBeNull();
    expect(parsePrice('no numbers here')).toBeNull();
  });

  it('converts currencies to AED', () => {
    expect(toAed(100, 'AED')).toBe(100);
    expect(toAed(100, 'USD')).toBeCloseTo(367.25, 2);
    expect(toAed(100, null)).toBe(100);
  });
});

describe('size extraction', () => {
  it('reads square feet', () => {
    const claim = parseSize('2 bedrooms, 1,200 sq ft');
    expect(claim?.value).toBe(1200);
    expect(claim?.unit).toBe('sqft');
  });

  it('reads square metres in Arabic', () => {
    const claim = parseSize('المساحة ١٢٠ متر مربع');
    expect(claim?.value).toBe(120);
    expect(claim?.unit).toBe('sqm');
  });

  it('reads m2 without a suffix explosion', () => {
    const claim = parseSize('Area 120 m²');
    expect(claim?.value).toBe(120);
    expect(claim?.unit).toBe('sqm');
  });

  it('converts square metres to square feet', () => {
    expect(toSqft(1, 'sqm')).toBeCloseTo(10.7639, 3);
    expect(toSqft(1200, 'sqft')).toBe(1200);
  });
});

describe('bedrooms', () => {
  it('reads English shorthand', () => {
    expect(parseBedrooms('Spacious 2BR apartment')?.value).toBe(2);
    expect(parseBedrooms('3 bedroom townhouse')?.value).toBe(3);
    expect(parseBedrooms('Studio for rent')?.value).toBe(0);
  });

  it('reads Arabic counts', () => {
    expect(parseBedrooms('شقة غرفتين')?.value).toBe(2);
    expect(parseBedrooms('٣ غرف نوم')?.value).toBe(3);
    expect(parseBedrooms('ستوديو')?.value).toBe(0);
  });
});

describe('community and permit numbers', () => {
  it('matches community names case-insensitively', () => {
    expect(matchCommunity('Dubai Marina', 'dubai marina').matches).toBe(true);
    expect(matchCommunity('Marina', 'Dubai Marina').matches).toBe(true);
    expect(matchCommunity('JBR', 'Dubai Marina').matches).toBe(false);
  });

  it('compares permit numbers as digits only', () => {
    expect(permitDigits('Permit 1234-5678')).toBe('12345678');
    expect(permitDigits('١٢٣٤٥٦٧٨')).toBe('12345678');
  });
});

describe('compareClaims (English)', () => {
  const reference: ReferenceDetails = {
    price: 1_450_000,
    currency: 'AED',
    community: 'Dubai Marina',
    bedrooms: 2,
    size: 1200,
    sizeUnit: 'sqft',
    permitNumber: '1234567890',
  };

  it('reports a price mismatch with both values and a confidence', () => {
    const claims: AdClaims = { price: parsePrice('Price AED 1,290,000') };
    const result = compareClaims(claims, reference);
    const mismatch = result.mismatches.find((entry) => entry.field === 'price');
    expect(mismatch).toBeDefined();
    expect(mismatch?.extractedValue).toBe('AED 1,290,000');
    expect(mismatch?.referenceValue).toBe('AED 1,450,000');
    expect(mismatch?.confidence).toBeGreaterThan(0);
    expect(mismatch?.confidence).toBeLessThanOrEqual(1);
    expect(mismatch?.detail).toContain('1,290,000');
  });

  it('tolerates rounding within 2%', () => {
    const claims: AdClaims = { price: parsePrice('Price AED 1,430,000') };
    const result = compareClaims(claims, reference);
    expect(result.mismatches).toHaveLength(0);
    expect(result.matches.map((match) => match.field)).toContain('price');
  });

  it('compares USD against an AED reference', () => {
    const claims: AdClaims = { price: parsePrice('USD 394,825') };
    const result = compareClaims(claims, reference);
    expect(result.mismatches).toHaveLength(0);
  });

  it('reports a size mismatch across units', () => {
    const claims: AdClaims = { size: parseSize('1,400 sq ft') };
    const result = compareClaims(claims, reference);
    const mismatch = result.mismatches.find((entry) => entry.field === 'size');
    expect(mismatch?.extractedValue).toBe('1,400 sqft');
    expect(mismatch?.referenceValue).toBe('1,200 sqft');
  });

  it('reports bedroom, community and permit mismatches', () => {
    const claims: AdClaims = {
      bedrooms: parseBedrooms('3 bedroom'),
      community: { value: 'Jumeirah Beach Residence', raw: 'JBR', confidence: 0.9 },
      permitNumber: { value: '9999999999', raw: 'permit 9999999999', confidence: 0.9 },
    };
    const result = compareClaims(claims, reference);
    const fields = result.mismatches.map((entry) => entry.field).sort();
    expect(fields).toEqual(['bedrooms', 'community', 'permit_number']);
  });

  it('skips fields the reference does not define', () => {
    const result = compareClaims({ price: parsePrice('AED 900,000') }, {
      community: 'Dubai Marina',
    });
    expect(result.mismatches).toHaveLength(0);
    expect(result.skipped.map((entry) => entry.field)).toContain('price');
    expect(result.checked).not.toContain('price');
  });

  it('reports hasReference=false for an empty reference', () => {
    const result = compareClaims({ price: parsePrice('AED 900,000') }, {});
    expect(result.hasReference).toBe(false);
    expect(result.mismatches).toHaveLength(0);
  });
});

describe('compareClaims (Arabic)', () => {
  const reference: ReferenceDetails = {
    price: 1_450_000,
    currency: 'AED',
    community: 'دبي مارينا',
    bedrooms: 2,
    size: 120,
    sizeUnit: 'sqm',
    permitNumber: '1234567890',
  };

  it('reports an Arabic price mismatch', () => {
    const claims = extractClaims(['السعر ١٬٢٩٠٬٠٠٠ درهم']);
    const result = compareClaims(claims, reference);
    const mismatch = result.mismatches.find((entry) => entry.field === 'price');
    expect(mismatch).toBeDefined();
    expect(mismatch?.extractedValue).toBe('AED 1,290,000');
    expect(mismatch?.referenceValue).toBe('AED 1,450,000');
  });

  it('reports an Arabic size mismatch across units', () => {
    const claims = extractClaims(['المساحة ١٤٠ متر مربع']);
    const result = compareClaims(claims, reference);
    const mismatch = result.mismatches.find((entry) => entry.field === 'size');
    expect(mismatch?.extractedValue).toBe('140 sqm');
    expect(mismatch?.referenceValue).toBe('120 sqm');
  });

  it('matches an Arabic size and bedroom count', () => {
    const claims = extractClaims(['شقة غرفتين، المساحة ١٢٠ متر مربع']);
    const result = compareClaims(claims, reference);
    expect(result.mismatches.map((entry) => entry.field)).not.toContain('size');
    expect(result.mismatches.map((entry) => entry.field)).not.toContain('bedrooms');
  });

  it('matches an Arabic permit number against Western digits', () => {
    const claims = extractClaims(['رقم التصريح ١٢٣٤٥٦٧٨٩٠']);
    const result = compareClaims(claims, reference);
    expect(result.mismatches.map((entry) => entry.field)).not.toContain('permit_number');
  });

  it('matches an Arabic community name', () => {
    const result = compareClaims(
      { community: { value: 'دبي مارينا', raw: 'دبي مارينا', confidence: 0.9 } },
      reference,
    );
    expect(result.mismatches).toHaveLength(0);
    expect(result.matches.map((entry) => entry.field)).toContain('community');
  });

  it('extracts price, size, bedrooms and permit number from mixed text', () => {
    const claims = extractClaims([
      'Luxury 2BR in Dubai Marina, 1,200 sq ft, AED 1,290,000',
      'شقة غرفتين في دبي مارينا، رقم التصريح ١٢٣٤٥٦٧٨٩٠',
    ]);
    expect(claims.price?.amount).toBe(1_290_000);
    expect(claims.size?.value).toBe(1200);
    expect(claims.bedrooms?.value).toBe(2);
    expect(claims.permitNumber?.value).toBe('1234567890');
  });
});
