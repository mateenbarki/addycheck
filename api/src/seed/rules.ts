import { pathToFileURL } from 'node:url';

import { newId } from '../db/ids.js';
import { closePool, pool, type Db } from '../db/pool.js';
import type { Severity } from '../types.js';

/**
 * Draft compliance rules for human review. Run with `npm run seed:rules`.
 *
 * Every rule is inserted as a DRAFT with version 1. A draft can only be activated once it
 * has a source URL, a reviewer and a review date — which is why the five rules below
 * without a source URL cannot be activated until compliance adds one. No legal citation is
 * invented here: only the URLs given to us are stored.
 */

export interface DraftRule {
  code: string;
  title: string;
  description: string;
  authority: string;
  sourceUrl: string | null;
  applicability: string;
  detectionMethod: string;
  severity: Severity;
  needsExternalVerification: boolean;
}

const SOURCE_PENDING = 'Source pending (compliance review)';

export const DRAFT_RULES: readonly DraftRule[] = [
  {
    code: 'QR-001',
    title: 'QR code shown on real estate ads, visual or written',
    description:
      'Real estate advertisements carry a QR code, either as a scannable image or as a written link. The checker looks for the QR code and records where it appears in the creative.',
    authority: 'Dubai Land Department',
    sourceUrl:
      'https://dubailand.gov.ae/en/news-media/dubai-land-department-strengthens-transparency-with-ai-enabled-real-estate-advertising-governance/',
    applicability: 'Every advert containing a QR code, visual or written',
    detectionMethod: 'qr_decode',
    severity: 'medium',
    needsExternalVerification: false,
  },
  {
    code: 'QR-002',
    title: 'QR code issued per ad permit; property match needs external verification',
    description:
      'The QR code is expected to belong to the ad permit for the advertised property. Matching the QR code to a specific permit and property cannot be done from the creative alone and always needs verification with the authority.',
    authority: 'Dubai Land Department',
    sourceUrl:
      'https://dubailand.gov.ae/en/news-media/dld-madmoun-re-ads-service-enhances-trust-and-transparency-in-the-real-estate-sector-with-widespread-corporate-commitment/',
    applicability: 'Adverts with a QR code where the property must match the ad permit',
    detectionMethod: 'external_verification',
    severity: 'high',
    needsExternalVerification: true,
  },
  {
    code: 'ADV-001',
    title: 'Advertiser permit may be required; check exemptions and current authority',
    description:
      'Advertising in the UAE may require an advertiser permit, with exemptions and current requirements set by the media authority. Exemptions and the current authority are checked by a human, not inferred by the checker.',
    authority: 'UAE Media Council',
    sourceUrl: 'https://uaemc.gov.ae/en/faq/',
    applicability: 'Adverts published by brokers or advertisers in the UAE',
    detectionMethod: 'external_verification',
    severity: 'high',
    needsExternalVerification: true,
  },
  {
    code: 'PERMIT-001',
    title: 'Permit number shown on the ad',
    description:
      'Draft: the ad should display the advertising permit number. No source URL has been attached yet, so this rule cannot be activated.',
    authority: SOURCE_PENDING,
    sourceUrl: null,
    applicability: 'Every property advert',
    detectionMethod: 'ocr',
    severity: 'high',
    needsExternalVerification: true,
  },
  {
    code: 'PERMIT-002',
    title: 'Ad details match the permit',
    description:
      'Draft: the price, community, property type and size in the ad should match the details registered against the permit. No source URL has been attached yet, so this rule cannot be activated.',
    authority: SOURCE_PENDING,
    sourceUrl: null,
    applicability: 'Every property advert that shows a permit number',
    detectionMethod: 'external_verification',
    severity: 'high',
    needsExternalVerification: true,
  },
  {
    code: 'ORN-001',
    title: 'ORN/BRN shown on the ad',
    description:
      'Draft: the ad should show the broker registration number (BRN) and the office registration number (ORN). No source URL has been attached yet, so this rule cannot be activated.',
    authority: SOURCE_PENDING,
    sourceUrl: null,
    applicability: 'Adverts published by a brokerage',
    detectionMethod: 'ocr',
    severity: 'medium',
    needsExternalVerification: true,
  },
  {
    code: 'OFFPLAN-001',
    title: 'Off-plan disclosures present',
    description:
      'Draft: off-plan adverts should carry the disclosures required for off-plan sales. No source URL has been attached yet, so this rule cannot be activated.',
    authority: SOURCE_PENDING,
    sourceUrl: null,
    applicability: 'Off-plan adverts',
    detectionMethod: 'text_extraction',
    severity: 'medium',
    needsExternalVerification: false,
  },
  {
    code: 'CLAIM-001',
    title: 'No misleading claims',
    description:
      'Draft: the creative should not contain misleading claims such as guaranteed returns or unverifiable superlatives. No source URL has been attached yet, so this rule cannot be activated.',
    authority: SOURCE_PENDING,
    sourceUrl: null,
    applicability: 'Every advert',
    detectionMethod: 'vision_language_model',
    severity: 'high',
    needsExternalVerification: false,
  },
];

export interface SeedResult {
  inserted: string[];
  skipped: string[];
}

/** Idempotent: an existing code is skipped, so re-running never duplicates a rule. */
export async function seedRules(db: Db = pool): Promise<SeedResult> {
  const inserted: string[] = [];
  const skipped: string[] = [];

  for (const rule of DRAFT_RULES) {
    const created = await db.query<{ id: string }>(
      `insert into rules
         (id, code, title, description, authority, source_url, applicability, detection_method,
          severity, needs_external_verification, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'draft')
       on conflict (code) do nothing
       returning id`,
      [
        newId('r'),
        rule.code,
        rule.title,
        rule.description,
        rule.authority,
        rule.sourceUrl,
        rule.applicability,
        rule.detectionMethod,
        rule.severity,
        rule.needsExternalVerification,
      ],
    );
    const ruleId = created.rows[0]?.id;
    if (!ruleId) {
      skipped.push(rule.code);
      continue;
    }
    await db.query(
      `insert into rule_versions
         (id, rule_id, version, title, description, authority, source_url, applicability,
          detection_method, severity, needs_external_verification, status)
       values ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, 'draft')`,
      [
        newId('rv'),
        ruleId,
        rule.title,
        rule.description,
        rule.authority,
        rule.sourceUrl,
        rule.applicability,
        rule.detectionMethod,
        rule.severity,
        rule.needsExternalVerification,
      ],
    );
    inserted.push(rule.code);
  }

  return { inserted, skipped };
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  seedRules()
    .then(async (result) => {
      console.log(
        `[seed:rules] inserted ${result.inserted.length} draft rules` +
          (result.skipped.length > 0 ? `, skipped existing: ${result.skipped.join(', ')}` : ''),
      );
      await closePool();
    })
    .catch(async (error: unknown) => {
      console.error(`[seed:rules] ${(error as Error).message}`);
      await closePool().catch(() => undefined);
      process.exitCode = 1;
    });
}
