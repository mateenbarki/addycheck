# Addycheck API contract

Base URL: `VITE_API_BASE_URL`. All requests send `Authorization: Bearer <Clerk session token>`.
User, organisation and role always come from the verified token plus our database — never
from a request body. JSON in, JSON out. Errors always have the shape:

```json
{ "error": { "code": "quota_exceeded", "message": "No checks left in this billing period." } }
```

Codes the client handles explicitly: `unauthorized` (401), `forbidden` (403),
`not_found` (404), `conflict` (409), `validation_failed` (422), `rate_limited` (429),
`quota_exceeded` (409), `setup_required` (503).

## Enumerations

```
Role            owner | manager | agent | platform_admin
InspectionStatus queued | processing | completed | completed_partial | failed
Result          high_risk | needs_review | no_issues        (null until completed)
Approval        not_submitted | pending | approved | rejected
Severity        high | medium | low | info
FileType        image | pdf | video
```

## GET /me

```json
{
  "user": { "id": "u_1", "email": "a@b.com", "name": "Aisha Khan", "brn": "12345" },
  "brokerage": { "id": "br_1", "name": "Marina Homes", "orn": "12345", "logoUrl": null },
  "role": "manager",
  "permissions": ["inspections.read", "inspections.create", "inspections.approve", "team.manage"],
  "usage": { "used": 12, "limit": 100, "percent": 12, "resetsAt": "2027-01-01T00:00:00.000Z", "planName": "Starter" }
}
```

`brokerage` is `null` for a signed-in user who has not created or joined one yet — the
client then routes to the create-brokerage screen. A `platform_admin` without a brokerage
sees the rules console only.

## GET /dashboard

```json
{
  "counts": { "inspections": 42, "issuesDetected": 18, "needsReview": 7, "noIssues": 17 },
  "usage": { "used": 82, "limit": 100, "percent": 82, "resetsAt": "2027-01-01T00:00:00.000Z", "planName": "Starter" },
  "recent": [
    { "id": "ev_1", "inspectionId": "ins_1", "fileName": "marina-ad.jpg",
      "action": "inspection.approved", "actorName": "Omar", "message": "Approved internally by brokerage",
      "at": "2026-12-28T09:12:00.000Z" }
  ]
}
```

## POST /uploads

Request `{ "filename": "ad.jpg", "mimeType": "image/jpeg", "size": 482113 }`.

Response `{ "uploadId": "up_1", "uploadUrl": "https://r2...", "expiresAt": "..." }`.

The client then `PUT`s the raw file to `uploadUrl` with the same `Content-Type`, showing
upload progress, and posts the resulting `uploadId` to `POST /inspections`.

Accepted: `image/jpeg`, `image/png`, `image/webp`, `application/pdf` (max 20 MB, PDF max
10 pages), `video/mp4`, `video/quicktime`, `video/webm` (max 100 MB, 60 seconds).
Violations return `422 validation_failed`.

## POST /inspections

Headers: `Idempotency-Key: <uuid>` (required; the same key returns the same inspection).

```json
{
  "uploadId": "up_1",
  "reference": {
    "price": 1450000, "currency": "AED", "period": "sale",
    "propertyType": "apartment", "community": "Dubai Marina",
    "bedrooms": 2, "size": 1200, "sizeUnit": "sqft",
    "permitNumber": "1234567890", "orn": "12345", "brn": "67890",
    "offPlan": false, "channel": "portal"
  }
}
```

All reference fields are optional. Response `{ "id": "ins_1", "status": "queued" }`.
`409 quota_exceeded` when the period allowance is exhausted; `409 conflict` when the
idempotency key was already used for a different upload.

## GET /inspections

Query: `search` (name or permit number), `result`, `approval`, `type`, `submitter`
(user id), `from`, `to` (ISO dates), `page` (1-based), `pageSize` (default 20, max 50).

```json
{
  "items": [{
    "id": "ins_1", "fileName": "marina-ad.jpg", "fileType": "image",
    "result": "needs_review", "approval": "pending",
    "submitter": { "id": "u_2", "name": "Sara" },
    "createdAt": "2026-12-20T10:00:00.000Z", "thumbnailUrl": "https://..."
  }],
  "page": 1, "pageSize": 20, "total": 42, "totalPages": 3,
  "submitters": [{ "id": "u_2", "name": "Sara" }]
}
```

## GET /inspections/:id

```json
{
  "id": "ins_1",
  "status": "completed",
  "stage": "findings",
  "stageLabel": "Reviewing evidence",
  "result": "needs_review",
  "error": null,
  "file": { "name": "marina-ad.jpg", "mimeType": "image/jpeg", "type": "image",
            "sizeBytes": 482113, "pages": null, "durationSeconds": null,
            "url": "https://...signed", "thumbnailUrl": "https://...signed" },
  "reference": { "price": 1450000, "currency": "AED", "...": "..." },
  "findings": [{
    "id": "f_1", "severity": "medium", "confidence": 0.82,
    "evidence": { "kind": "image", "page": null, "timestampSeconds": null,
                  "cropUrl": "https://...signed", "text": "QR code bottom right" },
    "rule": { "code": "QR-001", "title": "QR code shown on real estate ads",
              "authority": "Dubai Land Department",
              "sourceUrl": "https://dubailand.gov.ae/...", "version": 2 },
    "explanation": "...", "correction": "...", "needsExternalVerification": false
  }],
  "checks": {
    "passed": [{ "key": "file_type", "label": "File type and size", "status": "passed", "detail": null, "reason": null }],
    "notCompleted": [{ "key": "permit_match", "label": "Permit number matches listing", "status": "not_completed", "reason": "Requires external verification with DLD", "detail": null }]
  },
  "approval": { "state": "pending", "comment": null, "decidedBy": null, "decidedAt": null },
  "audit": [{ "id": "ae_1", "actorName": "Sara", "action": "inspection.submitted", "comment": null, "at": "2026-12-20T11:00:00.000Z" }],
  "createdAt": "2026-12-20T10:00:00.000Z",
  "completedAt": "2026-12-20T10:02:00.000Z",
  "actions": { "canRetry": false, "canSubmit": false, "canApprove": true, "canReject": true }
}
```

`stage` is a stable key (`validating`, `extracting`, `transcribing`, `analysing`,
`matching`, `rules`, `report`); the UI shows the label, never a fabricated percentage.

## Decisions

- `POST /inspections/:id/retry` → `{ id, status }` (only `failed`; consumes a check).
- `POST /inspections/:id/submit` → `{ id, approval: "pending" }`.
- `POST /inspections/:id/approve` `{ "comment": "..." }` → `{ id, approval: "approved" }`.
  A comment is required when the result is `high_risk` or `needs_review`.
- `POST /inspections/:id/reject` `{ "comment": "..." }` → `{ id, approval: "rejected" }`.
  A comment is always required. 422 when missing.
- `GET /inspections/:id/report.pdf` → `{ "url": "https://...signed", "expiresAt": "..." }`.

## Team

- `GET /team` → `{ members: [{ id, userId, name, email, role, status, joinedAt }],
  invitations: [{ id, email, role, createdAt, expiresAt }], seats: { used, limit } }`
- `POST /team/invitations` `{ email, role }` → `{ id, email, role, status: "pending" }`
  (409 `conflict` at the seat limit; Starter includes 3 seats counting pending invitations).
- `DELETE /team/invitations/:id` → 204
- `PATCH /team/members/:id` `{ role }` → updated member
- `DELETE /team/members/:id` → 204 (422 when removing the last owner)

## Settings

- `GET /settings` → `{ brokerage: { id, name, orn, logoUrl }, profile: { name, email, brn },
  plan: { name, priceMonthly, checkLimit, seatLimit, videoMaxSeconds, historyDays },
  retention: { days, notice }, usage: {...} }`
- `PATCH /settings` `{ brokerage?: { name, orn, logoUrl }, profile?: { name, brn } }` → same shape
- `POST /billing/checkout` → `{ url }`; `POST /billing/portal` → `{ url }`

## Admin (platform_admin only)

- `GET /admin/rules` → `{ rules: [Rule] }`; `POST /admin/rules` → Rule
- `PATCH /admin/rules/:id` → Rule (creates a new draft version)
- `POST /admin/rules/:id/activate` → Rule; `POST /admin/rules/:id/retire` → Rule
  Activation requires `sourceUrl`, `reviewer` and `lastReviewed`, else 422.
- `GET /admin/usage` → `{ periodStart, periodEnd, aiCostUsd, tokensIn, tokensOut,
  inspections, byModel: [{ model, calls, tokens, costUsd }] }`

```json
{ "id": "r_1", "code": "QR-001", "title": "...", "description": "...",
  "authority": "Dubai Land Department", "sourceUrl": "https://...",
  "effectiveDate": "2026-01-01", "lastReviewed": "2026-11-02", "reviewer": "Compliance",
  "applicability": "All adverts containing a QR code", "detectionMethod": "qr_decode",
  "severity": "medium", "needsExternalVerification": false,
  "status": "draft", "version": 1, "updatedAt": "2026-12-01T00:00:00.000Z" }
```

## Webhooks

- `POST /webhooks/clerk` — Svix signature, `user.created|updated|deleted`,
  `organization.created|updated|deleted`, `organizationMembership.created|updated|deleted`.
- `POST /webhooks/payments` — provider signature; subscription state and quota period.
  Repeats are idempotent via the provider event id.
