// Sample data for VITE_DEMO_MODE=true. Clearly labelled in the interface; never
// produced by the API and never used when demo mode is off.

import type {
  AdminUsage,
  InspectionDetail,
  Rule,
  Settings,
  Team,
  Usage,
} from '../lib/types'

export const SAMPLE_USAGE: Usage = {
  used: 34,
  limit: 100,
  percent: 34,
  resetsAt: '2027-01-01T00:00:00.000Z',
  planName: 'Starter',
}

export const SAMPLE_BROKERAGE = {
  id: 'br_sample',
  name: 'Marina Homes Real Estate',
  orn: '27431',
  logoUrl: null,
}

const QR_RULE = {
  code: 'QR-001',
  title: 'QR code shown on real estate ads',
  authority: 'Dubai Land Department',
  sourceUrl:
    'https://dubailand.gov.ae/en/news-media/dubai-land-department-strengthens-transparency-with-ai-enabled-real-estate-advertising-governance/',
  version: 2,
}

// A flat-colour SVG stands in for the advertisement being inspected, so the
// two-column report can be reviewed without shipping a real brokerage's ad.
const sampleAdSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="900" viewBox="0 0 720 900">
<rect width="720" height="900" fill="#F4F2F8"/>
<rect x="0" y="0" width="720" height="360" fill="#DED8EC"/>
<text x="40" y="150" font-family="Inter,Arial" font-size="30" fill="#4B2E83" font-weight="600">MARINA HOMES</text>
<text x="40" y="200" font-family="Inter,Arial" font-size="22" fill="#5F5C6B">2 Bedroom Apartment</text>
<text x="40" y="240" font-family="Inter,Arial" font-size="22" fill="#5F5C6B">Dubai Marina</text>
<text x="40" y="320" font-family="Inter,Arial" font-size="34" fill="#1C1B22" font-weight="600">AED 1,290,000</text>
<rect x="40" y="400" width="640" height="1" fill="#E4E2EA"/>
<text x="40" y="450" font-family="Inter,Arial" font-size="20" fill="#1C1B22">1,200 sqft · 2 baths · Marina view</text>
<text x="40" y="500" font-family="Inter,Arial" font-size="20" fill="#1C1B22">Guaranteed 9% rental return</text>
<text x="40" y="550" font-family="Inter,Arial" font-size="20" fill="#5F5C6B">Call 050 000 0000</text>
<rect x="40" y="640" width="140" height="140" fill="#FFFFFF" stroke="#E4E2EA"/>
<text x="60" y="720" font-family="Inter,Arial" font-size="14" fill="#5F5C6B">QR area</text>
<text x="40" y="830" font-family="Inter,Arial" font-size="14" fill="#5F5C6B">Sample advertisement for interface review</text>
</svg>`

export const SAMPLE_AD_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sampleAdSvg)}`

const NOT_COMPLETED_EXTERNAL = {
  key: 'qr_permit_match',
  label: 'QR code matches the ad permit',
  status: 'not_completed' as const,
  detail: null,
  reason: 'Requires external verification with the permit issuer. Addycheck does not open QR links.',
}

const EXTERNAL_ADVERTISER_PERMIT = {
  key: 'advertiser_permit',
  label: 'Advertiser permit and exemptions',
  status: 'not_completed' as const,
  detail: null,
  reason: 'Requires external verification with the issuing authority.',
}

const PASSED_CHECKS = [
  { key: 'file_type', label: 'File type, size and pages', status: 'passed' as const, detail: 'JPEG, 482 KB', reason: null },
  { key: 'text_extraction', label: 'English and Arabic text extraction', status: 'passed' as const, detail: '3 text blocks read', reason: null },
  { key: 'qr_decode', label: 'QR code detection and decoding', status: 'passed' as const, detail: 'No QR code found in the image', reason: null },
  { key: 'ai_analysis', label: 'Visual and claim analysis', status: 'passed' as const, detail: null, reason: null },
]

function baseAudit(submitter: string, createdAt: string) {
  return [
    {
      id: 'ae_1',
      actorName: submitter,
      action: 'inspection.created',
      comment: null,
      at: createdAt,
    },
    {
      id: 'ae_2',
      actorName: 'Addycheck',
      action: 'inspection.completed',
      comment: null,
      at: createdAt,
    },
  ]
}

export const SAMPLE_INSPECTIONS: InspectionDetail[] = [
  {
    id: 'ins_sample_qr',
    status: 'completed',
    stage: null,
    stageLabel: null,
    result: 'needs_review',
    error: null,
    file: {
      name: 'marina-tower-2br.jpg',
      mimeType: 'image/jpeg',
      type: 'image',
      sizeBytes: 493568,
      pages: null,
      durationSeconds: null,
      url: SAMPLE_AD_URL,
      thumbnailUrl: SAMPLE_AD_URL,
    },
    reference: {
      price: 1290000,
      currency: 'AED',
      period: 'sale',
      propertyType: 'Apartment',
      community: 'Dubai Marina',
      bedrooms: 2,
      size: 1200,
      sizeUnit: 'sqft',
      permitNumber: '7123456789',
      orn: '27431',
      brn: '41209',
      offPlan: false,
      channel: 'portal',
    },
    findings: [
      {
        id: 'f_qr',
        severity: 'medium',
        confidence: 0.91,
        evidence: {
          kind: 'image',
          page: null,
          timestampSeconds: null,
          cropUrl: null,
          text: 'The bottom-right block is empty white space labelled "QR area" in the layout; no QR code is present in the rendered image.',
        },
        rule: QR_RULE,
        explanation:
          'Dubai Land Department guidance asks for an advertisement QR code that links the advert to its permit. This advertisement shows a blank area where a QR code would sit, so a reader cannot reach the permit information from the ad itself.',
        correction:
          'Add the QR code issued for this advertisement’s permit, large enough to scan at the size the ad is published, and keep the surrounding area clear.',
        needsExternalVerification: false,
      },
    ],
    checks: {
      passed: PASSED_CHECKS,
      notCompleted: [
        NOT_COMPLETED_EXTERNAL,
        {
          ...EXTERNAL_ADVERTISER_PERMIT,
          reason: 'The advertisement does not show an advertiser permit number; whether one is required depends on the channel and exemptions.',
        },
      ],
    },
    approval: {
      state: 'pending',
      comment: null,
      decidedBy: null,
      decidedAt: null,
    },
    audit: [
      ...baseAudit('Sara Haddad', '2026-12-20T09:58:00.000Z'),
      {
        id: 'ae_3',
        actorName: 'Sara Haddad',
        action: 'inspection.submitted',
        comment: 'Please review before it goes to the portal.',
        at: '2026-12-20T10:04:00.000Z',
      },
    ],
    createdAt: '2026-12-20T09:58:00.000Z',
    completedAt: '2026-12-20T10:00:00.000Z',
    actions: { canRetry: false, canSubmit: false, canApprove: true, canReject: true },
  },
  {
    id: 'ins_sample_clean',
    status: 'completed',
    stage: null,
    stageLabel: null,
    result: 'no_issues',
    error: null,
    file: {
      name: 'downtown-penthouse.mp4',
      mimeType: 'video/mp4',
      type: 'video',
      sizeBytes: 18874368,
      pages: null,
      durationSeconds: 42,
      url: '',
      thumbnailUrl: null,
    },
    reference: {
      price: 3200000,
      currency: 'AED',
      period: 'sale',
      propertyType: 'Penthouse',
      community: 'Downtown Dubai',
      bedrooms: 3,
      size: 2100,
      sizeUnit: 'sqft',
      permitNumber: '7123456790',
      orn: '27431',
      brn: '41209',
      offPlan: false,
      channel: 'social',
    },
    findings: [],
    checks: {
      passed: [
        ...PASSED_CHECKS,
        { key: 'video_frames', label: 'Video frames and scene changes', status: 'passed', detail: '42 frames at 1 per second', reason: null },
        { key: 'audio', label: 'Audio transcript', status: 'passed', detail: '31 seconds of speech transcribed', reason: null },
        { key: 'qr_decode', label: 'QR code detection and decoding', status: 'passed', detail: 'QR code decoded at 00:06, 00:31 and 00:38', reason: null },
      ],
      notCompleted: [NOT_COMPLETED_EXTERNAL, EXTERNAL_ADVERTISER_PERMIT],
    },
    approval: {
      state: 'approved',
      comment: 'Checked the permit number against the listing. Fine to publish.',
      decidedBy: 'Omar Farouk',
      decidedAt: '2026-12-19T08:30:00.000Z',
    },
    audit: [
      ...baseAudit('Omar Farouk', '2026-12-18T14:00:00.000Z'),
      {
        id: 'ae_4',
        actorName: 'Omar Farouk',
        action: 'inspection.approved',
        comment: 'Checked the permit number against the listing. Fine to publish.',
        at: '2026-12-19T08:30:00.000Z',
      },
    ],
    createdAt: '2026-12-18T14:00:00.000Z',
    completedAt: '2026-12-18T14:03:00.000Z',
    actions: { canRetry: false, canSubmit: false, canApprove: true, canReject: true },
  },
  {
    id: 'ins_sample_price',
    status: 'completed_partial',
    stage: null,
    stageLabel: null,
    result: 'needs_review',
    error: null,
    file: {
      name: 'jvc-villa-ad.pdf',
      mimeType: 'application/pdf',
      type: 'pdf',
      sizeBytes: 1126400,
      pages: 2,
      durationSeconds: null,
      url: SAMPLE_AD_URL,
      thumbnailUrl: SAMPLE_AD_URL,
    },
    reference: {
      price: 1450000,
      currency: 'AED',
      period: 'sale',
      propertyType: 'Villa',
      community: 'Jumeirah Village Circle',
      bedrooms: 4,
      size: 2400,
      sizeUnit: 'sqft',
      permitNumber: '7123456791',
      orn: '27431',
      brn: null,
      offPlan: false,
      channel: 'print',
    },
    findings: [
      {
        id: 'f_qr_pdf',
        severity: 'medium',
        confidence: 0.74,
        evidence: {
          kind: 'pdf_page',
          page: 2,
          timestampSeconds: null,
          cropUrl: null,
          text: 'Page 2 carries a QR code at 38 mm wide with a quiet zone of 1 mm on two sides.',
        },
        rule: QR_RULE,
        explanation:
          'The QR code on page 2 is printed with almost no quiet zone and sits close to the page edge, which makes it hard to scan on a printed flyer.',
        correction: 'Increase the QR code to at least 25 mm with a 4-module quiet zone on all sides and move it away from the trim edge.',
        needsExternalVerification: false,
      },
    ],
    checks: {
      passed: PASSED_CHECKS.filter((check) => check.key !== 'ai_analysis'),
      notCompleted: [
        NOT_COMPLETED_EXTERNAL,
        EXTERNAL_ADVERTISER_PERMIT,
        {
          key: 'price_match',
          label: 'Price matches your details',
          status: 'failed',
          detail: 'The advertisement shows AED 1,290,000. Your details say AED 1,450,000.',
          reason: 'No active rule version covers price mismatches yet, so this is shown as a check, not a finding.',
        },
        {
          key: 'audio',
          label: 'Audio transcript',
          status: 'not_completed',
          detail: null,
          reason: 'This advertisement has no audio track.',
        },
      ],
    },
    approval: {
      state: 'not_submitted',
      comment: null,
      decidedBy: null,
      decidedAt: null,
    },
    audit: baseAudit('Aisha Khan', '2026-12-16T11:20:00.000Z'),
    createdAt: '2026-12-16T11:20:00.000Z',
    completedAt: '2026-12-16T11:23:00.000Z',
    actions: { canRetry: false, canSubmit: true, canApprove: true, canReject: true },
  },
  {
    id: 'ins_sample_failed',
    status: 'failed',
    stage: null,
    stageLabel: null,
    result: null,
    error: {
      code: 'extraction_failed',
      message: 'The video could not be read past 12 seconds. The file may be damaged. No check was used.',
    },
    file: {
      name: 'open-house.mov',
      mimeType: 'video/quicktime',
      type: 'video',
      sizeBytes: 43253760,
      pages: null,
      durationSeconds: null,
      url: '',
      thumbnailUrl: null,
    },
    reference: {
      price: null,
      currency: null,
      period: null,
      propertyType: null,
      community: null,
      bedrooms: null,
      size: null,
      sizeUnit: null,
      permitNumber: null,
      orn: null,
      brn: null,
      offPlan: null,
      channel: null,
    },
    findings: [],
    checks: { passed: [], notCompleted: [] },
    approval: {
      state: 'not_submitted',
      comment: null,
      decidedBy: null,
      decidedAt: null,
    },
    audit: [
      ...baseAudit('Sara Haddad', '2026-12-14T16:40:00.000Z'),
      {
        id: 'ae_5',
        actorName: 'Addycheck',
        action: 'inspection.failed',
        comment: 'The video could not be read past 12 seconds.',
        at: '2026-12-14T16:41:00.000Z',
      },
    ],
    createdAt: '2026-12-14T16:40:00.000Z',
    completedAt: null,
    actions: { canRetry: true, canSubmit: false, canApprove: false, canReject: false },
  },
]

export const SAMPLE_TEAM: Team = {
  members: [
    {
      id: 'm_1',
      userId: 'u_1',
      name: 'Aisha Khan',
      email: 'aisha@marinahomes.example',
      role: 'owner',
      status: 'active',
      joinedAt: '2026-06-01T08:00:00.000Z',
    },
    {
      id: 'm_2',
      userId: 'u_2',
      name: 'Omar Farouk',
      email: 'omar@marinahomes.example',
      role: 'manager',
      status: 'active',
      joinedAt: '2026-06-14T08:00:00.000Z',
    },
  ],
  invitations: [
    {
      id: 'inv_1',
      email: 'yousef@marinahomes.example',
      role: 'agent',
      createdAt: '2026-12-22T09:00:00.000Z',
      expiresAt: '2027-01-05T09:00:00.000Z',
    },
  ],
  seats: { used: 3, limit: 3 },
}

export const SAMPLE_SETTINGS: Settings = {
  brokerage: SAMPLE_BROKERAGE,
  profile: { name: 'Aisha Khan', email: 'aisha@marinahomes.example', brn: '41209' },
  plan: {
    name: 'Starter',
    priceMonthly: 149,
    checkLimit: 100,
    seatLimit: 3,
    videoMaxSeconds: 60,
    historyDays: 30,
  },
  retention: {
    days: 30,
    notice:
      'Files, findings and reports are deleted 30 days after an inspection. A minimal approval log (who decided, when, and the file hash) is kept.',
  },
  usage: SAMPLE_USAGE,
}

export const SAMPLE_RULES: Rule[] = [
  {
    id: 'r_qr_ads',
    code: 'QR-001',
    title: 'QR code shown on real estate ads',
    description:
      'Real estate advertisements are expected to carry the QR code that links the advert to its permit information.',
    authority: 'Dubai Land Department',
    sourceUrl:
      'https://dubailand.gov.ae/en/news-media/dubai-land-department-strengthens-transparency-with-ai-enabled-real-estate-advertising-governance/',
    effectiveDate: '2026-09-01',
    lastReviewed: '2026-11-02',
    reviewer: 'Compliance review',
    applicability: 'All advertisement formats where a QR code can be shown',
    detectionMethod: 'qr_decode',
    severity: 'medium',
    needsExternalVerification: false,
    status: 'active',
    version: 2,
    updatedAt: '2026-11-02T10:00:00.000Z',
  },
  {
    id: 'r_qr_permit',
    code: 'QR-002',
    title: 'QR code issued per ad permit',
    description:
      'A QR code is issued for each advertisement permit; matching it to the property needs verification outside Addycheck.',
    authority: 'Dubai Land Department',
    sourceUrl:
      'https://dubailand.gov.ae/en/news-media/dld-madmoun-re-ads-service-enhances-trust-and-transparency-in-the-real-estate-sector-with-widespread-corporate-commitment/',
    effectiveDate: '2026-09-01',
    lastReviewed: '2026-11-02',
    reviewer: 'Compliance review',
    applicability: 'Advertisements that display a QR code',
    detectionMethod: 'external_verification',
    severity: 'medium',
    needsExternalVerification: true,
    status: 'active',
    version: 1,
    updatedAt: '2026-11-02T10:00:00.000Z',
  },
  {
    id: 'r_advertiser_permit',
    code: 'ADV-001',
    title: 'Advertiser permit may be required',
    description:
      'Advertisers may need a permit for real estate advertising. Exemptions and the current authority are checked outside Addycheck.',
    authority: 'UAE Media Council',
    sourceUrl: 'https://uaemc.gov.ae/en/faq/',
    effectiveDate: null,
    lastReviewed: '2026-10-18',
    reviewer: 'Compliance review',
    applicability: 'All brokerage advertising',
    detectionMethod: 'external_verification',
    severity: 'high',
    needsExternalVerification: true,
    status: 'active',
    version: 1,
    updatedAt: '2026-10-18T10:00:00.000Z',
  },
  {
    id: 'r_permit_shown',
    code: 'PERMIT-001',
    title: 'Permit number shown on the advertisement',
    description: 'The advertisement should show the permit number it was issued under.',
    authority: 'Unassigned',
    sourceUrl: null,
    effectiveDate: null,
    lastReviewed: null,
    reviewer: null,
    applicability: 'All advertisement formats',
    detectionMethod: 'ai_text',
    severity: 'medium',
    needsExternalVerification: false,
    status: 'draft',
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'r_permit_match',
    code: 'PERMIT-002',
    title: 'Details match the permit',
    description: 'Price, size, bedrooms and community should match the details on the permit.',
    authority: 'Unassigned',
    sourceUrl: null,
    effectiveDate: null,
    lastReviewed: null,
    reviewer: null,
    applicability: 'Advertisements with a permit number',
    detectionMethod: 'reference_compare',
    severity: 'high',
    needsExternalVerification: false,
    status: 'draft',
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'r_orn_brn',
    code: 'ORN-001',
    title: 'ORN and BRN shown',
    description: 'The advertisement shows the brokerage ORN and the broker BRN.',
    authority: 'Unassigned',
    sourceUrl: null,
    effectiveDate: null,
    lastReviewed: null,
    reviewer: null,
    applicability: 'All advertisement formats',
    detectionMethod: 'ai_text',
    severity: 'low',
    needsExternalVerification: false,
    status: 'draft',
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'r_offplan',
    code: 'OFFPLAN-001',
    title: 'Off-plan disclosures',
    description: 'Off-plan advertisements carry the disclosures required for off-plan sales.',
    authority: 'Unassigned',
    sourceUrl: null,
    effectiveDate: null,
    lastReviewed: null,
    reviewer: null,
    applicability: 'Off-plan projects',
    detectionMethod: 'ai_text',
    severity: 'high',
    needsExternalVerification: false,
    status: 'draft',
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'r_claims',
    code: 'CLAIM-001',
    title: 'Misleading claims',
    description:
      'Guaranteed returns, false scarcity and unverifiable statements are treated as misleading claims.',
    authority: 'Unassigned',
    sourceUrl: null,
    effectiveDate: null,
    lastReviewed: null,
    reviewer: null,
    applicability: 'All advertisement formats',
    detectionMethod: 'ai_text',
    severity: 'high',
    needsExternalVerification: false,
    status: 'draft',
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
]

export const SAMPLE_ADMIN_USAGE: AdminUsage = {
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  aiCostUsd: 18.42,
  tokensIn: 1284000,
  tokensOut: 96400,
  inspections: 214,
  byModel: [
    { model: 'gemini-2.5-flash', calls: 396, tokens: 1204300, costUsd: 15.18 },
    { model: 'gemini-2.5-pro', calls: 42, tokens: 176100, costUsd: 3.24 },
  ],
}
