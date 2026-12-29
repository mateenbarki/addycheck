/**
 * Immutable report snapshot + PDF rendering.
 *
 * The snapshot holds every field the report API shape exposes (result, reason,
 * findings with evidence and rule provenance, checks, approval, audit trail, file
 * metadata) and is frozen so it can never be mutated after it is written. The PDF is
 * rendered from the snapshot only, uploaded with `storage.putObject` and the object
 * key is stored in `reports.pdf_object_key`.
 */

import { createHash } from 'node:crypto';

import { putObject, reportObjectKey } from '../services/storage.js';
import type { ReferenceDetails } from './compare.js';
import type {
  CheckResultInput,
  CheckStatus,
  Evidence,
  ExtractionResult,
  FileType,
  ResultValue,
  RuleFinding,
  Severity,
} from './types.js';

export const SNAPSHOT_VERSION = 1;

export const REPORT_DISCLAIMER =
  'Addycheck is an automated pre-publication aid. It is not official DLD certification or legal advice and does not guarantee compliance.';

export interface SnapshotFinding {
  severity: Severity;
  confidence: number;
  explanation: string;
  correction: string;
  evidence: {
    kind: Evidence['kind'];
    page: number | null;
    timestampSeconds: number | null;
    cropKey: string | null;
    text: string;
  };
  rule: {
    code: string;
    title: string;
    authority: string;
    sourceUrl: string;
    version: number;
  };
  needsExternalVerification: boolean;
}

export interface SnapshotCheck {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string | null;
  reason: string | null;
}

export interface SnapshotAuditEntry {
  id: string;
  actorName: string | null;
  action: string;
  comment: string | null;
  at: string;
}

export interface SnapshotInput {
  inspection: {
    id: string;
    createdAt: string;
    completedAt: string | null;
    reference: ReferenceDetails;
  };
  brokerage: { name: string; orn: string | null };
  file: {
    name: string;
    mimeType: string;
    type: FileType;
    sizeBytes: number;
    pages: number | null;
    durationSeconds: number | null;
    sha256: string;
  };
  result: { value: ResultValue; reason: string };
  findings: RuleFinding[];
  checks: CheckResultInput[];
  approval: {
    state: string;
    comment: string | null;
    decidedBy: string | null;
    decidedAt: string | null;
  };
  audit: SnapshotAuditEntry[];
  extraction?: ExtractionResult | null;
  generatedAt?: string;
}

export interface ReportSnapshot {
  version: typeof SNAPSHOT_VERSION;
  generatedAt: string;
  inspectionId: string;
  inspectionCreatedAt: string;
  completedAt: string | null;
  brokerage: { name: string; orn: string | null };
  file: SnapshotInput['file'];
  reference: Record<string, unknown>;
  result: { value: ResultValue; reason: string };
  findings: SnapshotFinding[];
  checks: { passed: SnapshotCheck[]; failed: SnapshotCheck[]; notCompleted: SnapshotCheck[] };
  approval: SnapshotInput['approval'];
  audit: SnapshotAuditEntry[];
  evidenceSummary: {
    qrCodesFound: number;
    qrCodesUnreadable: number;
    transcriptSegments: number;
    suspiciousContentNotes: number;
    textSample: { english: string; arabic: string };
  };
  disclaimer: string;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

function toSnapshotFinding(finding: RuleFinding): SnapshotFinding {
  return {
    severity: finding.severity,
    confidence: Math.round(finding.confidence * 100) / 100,
    explanation: finding.explanation,
    correction: finding.correction,
    evidence: {
      kind: finding.evidence?.kind ?? 'text',
      page: finding.evidence?.page ?? null,
      timestampSeconds: finding.evidence?.timestampSeconds ?? null,
      cropKey: finding.evidence?.cropKey ?? null,
      text: finding.evidence?.text ?? '',
    },
    rule: {
      code: finding.ruleCode,
      title: finding.ruleTitle,
      authority: finding.ruleAuthority,
      sourceUrl: finding.ruleSourceUrl,
      version: finding.ruleVersion,
    },
    needsExternalVerification: finding.needsExternalVerification,
  };
}

function toSnapshotCheck(check: CheckResultInput): SnapshotCheck {
  return {
    key: check.key,
    label: check.label,
    status: check.status,
    detail: check.detail ?? null,
    reason: check.reason ?? null,
  };
}

/** Build the immutable report snapshot. Never reads or writes the database. */
export function buildSnapshot(input: SnapshotInput): ReportSnapshot {
  const extraction = input.extraction ?? null;
  const snapshot: ReportSnapshot = {
    version: SNAPSHOT_VERSION,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    inspectionId: input.inspection.id,
    inspectionCreatedAt: input.inspection.createdAt,
    completedAt: input.inspection.completedAt,
    brokerage: { name: input.brokerage.name, orn: input.brokerage.orn },
    file: { ...input.file },
    reference: { ...(input.inspection.reference as Record<string, unknown>) },
    result: { value: input.result.value, reason: input.result.reason },
    findings: input.findings.map(toSnapshotFinding),
    checks: {
      passed: input.checks.filter((check) => check.status === 'passed').map(toSnapshotCheck),
      failed: input.checks.filter((check) => check.status === 'failed').map(toSnapshotCheck),
      notCompleted: input.checks
        .filter((check) => check.status === 'not_completed')
        .map(toSnapshotCheck),
    },
    approval: { ...input.approval },
    audit: input.audit.map((entry) => ({ ...entry })),
    evidenceSummary: {
      qrCodesFound: extraction?.qrCodes.length ?? 0,
      qrCodesUnreadable: extraction?.qrCodes.filter((code) => !code.readable).length ?? 0,
      transcriptSegments: extraction?.transcript.length ?? 0,
      suspiciousContentNotes: extraction?.suspiciousContent.length ?? 0,
      textSample: {
        english: (extraction?.text.english ?? '').slice(0, 2000),
        arabic: (extraction?.text.arabic ?? '').slice(0, 2000),
      },
    },
    disclaimer: REPORT_DISCLAIMER,
  };
  return deepFreeze(snapshot);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const RESULT_LABELS: Record<ResultValue, string> = {
  high_risk: 'High Risk',
  needs_review: 'Needs Review',
  no_issues: 'No Issues Detected',
};

const SEVERITY_LABELS: Record<Severity, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
};

function formatEvidence(evidence: SnapshotFinding['evidence']): string {
  const parts: string[] = [];
  if (evidence.page !== null) parts.push(`Page ${evidence.page}`);
  if (evidence.timestampSeconds !== null) {
    parts.push(`At ${evidence.timestampSeconds.toFixed(1)}s`);
  }
  if (evidence.cropKey) parts.push('Cropped evidence image attached');
  return parts.join(' - ');
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Render the snapshot to a printable HTML document (A4, Inter + Noto Naskh Arabic). */
export function renderSnapshotHtml(snapshot: ReportSnapshot): string {
  const findings = snapshot.findings
    .map(
      (finding, index) => `
      <article class="finding finding-${escapeHtml(finding.severity)}">
        <header>
          <span class="badge badge-${escapeHtml(finding.severity)}">${escapeHtml(
            SEVERITY_LABELS[finding.severity],
          )}</span>
          <h3>${index + 1}. ${escapeHtml(finding.rule.title)}</h3>
          <span class="code">${escapeHtml(finding.rule.code)} v${finding.rule.version}</span>
        </header>
        <p class="meta">${escapeHtml(finding.rule.authority)}${
          finding.rule.sourceUrl ? ` &middot; ${escapeHtml(finding.rule.sourceUrl)}` : ''
        } &middot; confidence ${(finding.confidence * 100).toFixed(0)}%</p>
        <p class="explanation">${escapeHtml(finding.explanation)}</p>
        ${
          finding.correction
            ? `<p class="correction"><strong>Correction:</strong> ${escapeHtml(finding.correction)}</p>`
            : ''
        }
        <p class="evidence" dir="auto">${escapeHtml(formatEvidence(finding.evidence))}${
          finding.evidence.text ? ` &middot; <span class="ar">${escapeHtml(finding.evidence.text)}</span>` : ''
        }</p>
      </article>`,
    )
    .join('');

  const checkList = (title: string, checks: SnapshotCheck[]): string => {
    if (checks.length === 0) return '';
    return `<section class="checks"><h3>${escapeHtml(title)}</h3><ul>${checks
      .map(
        (check) =>
          `<li><strong>${escapeHtml(check.label)}</strong>${
            check.detail ? ` &middot; ${escapeHtml(check.detail)}` : ''
          }${check.reason ? ` &middot; <em>${escapeHtml(check.reason)}</em>` : ''}</li>`,
      )
      .join('')}</ul></section>`;
  };

  const audit = snapshot.audit
    .map(
      (entry) =>
        `<tr><td>${escapeHtml(entry.at)}</td><td>${escapeHtml(entry.actorName ?? 'System')}</td><td>${escapeHtml(
          entry.action,
        )}</td><td>${escapeHtml(entry.comment ?? '')}</td></tr>`,
    )
    .join('');

  const referenceRows = Object.entries(snapshot.reference)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(
      ([key, value]) =>
        `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(
          typeof value === 'object' ? JSON.stringify(value) : String(value),
        )}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Addycheck report ${escapeHtml(snapshot.inspectionId)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Inter', 'Noto Naskh Arabic', 'Noto Sans Arabic', system-ui, sans-serif;
         color: #101828; font-size: 11px; line-height: 1.5; margin: 0; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 20px 0 8px; border-bottom: 1px solid #e4e7ec; padding-bottom: 4px; }
  h3 { font-size: 12px; margin: 0; }
  .ar { font-family: 'Noto Naskh Arabic', 'Noto Sans Arabic', sans-serif; }
  header.masthead { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .brand { font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #475467; font-size: 10px; }
  .result { padding: 10px 12px; border-radius: 8px; border: 1px solid #e4e7ec; background: #f9fafb; }
  .result-value { font-size: 16px; font-weight: 700; }
  .result-high_risk { color: #b42318; }
  .result-needs_review { color: #b54708; }
  .result-no_issues { color: #027a48; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 4px 6px; border-bottom: 1px solid #f2f4f7; }
  th { color: #475467; font-weight: 600; width: 32%; }
  .finding { border: 1px solid #e4e7ec; border-left-width: 3px; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; page-break-inside: avoid; }
  .finding-high { border-left-color: #d92d20; }
  .finding-medium { border-left-color: #f79009; }
  .finding-low { border-left-color: #fdb022; }
  .finding-info { border-left-color: #98a2b3; }
  .finding header { display: flex; align-items: baseline; gap: 8px; }
  .badge { font-size: 9px; text-transform: uppercase; letter-spacing: 0.05em; padding: 1px 6px; border-radius: 999px; background: #f2f4f7; color: #344054; }
  .badge-high { background: #fee4e2; color: #b42318; }
  .badge-medium { background: #fef0c7; color: #b54708; }
  .code { margin-left: auto; color: #667085; font-size: 10px; }
  .meta, .evidence { color: #475467; margin: 4px 0 0; }
  .explanation, .correction { margin: 6px 0 0; }
  .checks ul { margin: 0; padding-left: 16px; }
  footer { margin-top: 20px; color: #667085; font-size: 9px; border-top: 1px solid #e4e7ec; padding-top: 6px; }
</style>
</head>
<body>
  <header class="masthead">
    <div>
      <p class="brand">Addycheck compliance report</p>
      <h1>${escapeHtml(snapshot.brokerage.name)}</h1>
      <p class="meta">Inspection ${escapeHtml(snapshot.inspectionId)} &middot; generated ${escapeHtml(
        snapshot.generatedAt,
      )}${snapshot.brokerage.orn ? ` &middot; ORN ${escapeHtml(snapshot.brokerage.orn)}` : ''}</p>
    </div>
    <div class="result">
      <div class="result-value result-${escapeHtml(snapshot.result.value)}">${escapeHtml(
        RESULT_LABELS[snapshot.result.value],
      )}</div>
      <div class="meta">${escapeHtml(snapshot.result.reason)}</div>
    </div>
  </header>

  <h2>Advertisement</h2>
  <table>
    <tr><th>File</th><td>${escapeHtml(snapshot.file.name)} (${escapeHtml(snapshot.file.mimeType)}, ${escapeHtml(
      formatBytes(snapshot.file.sizeBytes),
    )})</td></tr>
    <tr><th>Type</th><td>${escapeHtml(snapshot.file.type)}${
      snapshot.file.pages !== null ? ` &middot; ${snapshot.file.pages} pages` : ''
    }${
      snapshot.file.durationSeconds !== null
        ? ` &middot; ${snapshot.file.durationSeconds.toFixed(1)}s`
        : ''
    }</td></tr>
    <tr><th>SHA-256</th><td class="mono">${escapeHtml(snapshot.file.sha256)}</td></tr>
    <tr><th>Submitted</th><td>${escapeHtml(snapshot.inspectionCreatedAt)}${
      snapshot.completedAt ? ` &middot; completed ${escapeHtml(snapshot.completedAt)}` : ''
    }</td></tr>
  </table>

  ${
    referenceRows.length > 0
      ? `<h2>Reference details</h2><table>${referenceRows}</table>`
      : ''
  }

  <h2>Findings (${snapshot.findings.length})</h2>
  ${findings.length > 0 ? findings : '<p class="meta">No rule violations were found.</p>'}

  <h2>Checks</h2>
  ${checkList('Failed', snapshot.checks.failed)}
  ${checkList('Not completed', snapshot.checks.notCompleted)}
  ${checkList('Passed', snapshot.checks.passed)}

  <h2>Approval</h2>
  <table>
    <tr><th>State</th><td>${escapeHtml(snapshot.approval.state)}</td></tr>
    <tr><th>Decided by</th><td>${escapeHtml(snapshot.approval.decidedBy ?? 'Not decided')}</td></tr>
    <tr><th>Decided at</th><td>${escapeHtml(snapshot.approval.decidedAt ?? '-')}</td></tr>
    <tr><th>Comment</th><td dir="auto">${escapeHtml(snapshot.approval.comment ?? '-')}</td></tr>
  </table>

  <h2>Audit trail</h2>
  ${
    audit.length > 0
      ? `<table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Comment</th></tr></thead><tbody>${audit}</tbody></table>`
      : '<p class="meta">No audit entries.</p>'
  }

  <footer>${escapeHtml(snapshot.disclaimer)} Snapshot v${snapshot.version}.</footer>
</body>
</html>`;
}

export interface SnapshotDeps {
  renderPdf?: (html: string) => Promise<Buffer>;
  upload?: (key: string, body: Buffer, contentType: string) => Promise<void>;
}

/** Render HTML to PDF with Chromium (Playwright), A4 print CSS. */
export async function renderSnapshotPdf(html: string): Promise<Buffer> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--no-sandbox', '--font-render-hinting=none'] });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="font-size:8px;width:100%;text-align:center;color:#667085">Addycheck &middot; page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
      margin: { top: '16mm', bottom: '18mm', left: '14mm', right: '14mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/**
 * Conventional object key for the report PDF (`inspections/<id>/report.pdf`), shared with
 * `services/storage.ts` so both halves agree on the location.
 */
export function snapshotObjectKey(inspectionId: string, _sha256?: string): string {
  return reportObjectKey(inspectionId);
}

/**
 * Render and store the report PDF. Returns the object key and hash that the caller
 * writes to `reports.pdf_object_key` / `reports.snapshot`.
 */
export async function createReportPdf(
  snapshot: ReportSnapshot,
  deps: SnapshotDeps = {},
): Promise<{ objectKey: string; sha256: string; sizeBytes: number }> {
  const html = renderSnapshotHtml(snapshot);
  const renderPdf = deps.renderPdf ?? renderSnapshotPdf;
  const pdf = await renderPdf(html);
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const objectKey = snapshotObjectKey(snapshot.inspectionId, sha256);
  const upload = deps.upload ?? putObject;
  await upload(objectKey, pdf, 'application/pdf');
  return { objectKey, sha256, sizeBytes: pdf.length };
}
