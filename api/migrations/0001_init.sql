-- Addycheck initial schema.
-- Applied once, in filename order, by `npm run migrate` (src/db/migrate.ts).
-- Do not edit after it has been applied anywhere: add 0002_*.sql instead.

create type member_role as enum ('owner', 'manager', 'agent', 'platform_admin');
create type membership_status as enum ('active', 'invited', 'removed');
create type subscription_status as enum ('trialing', 'active', 'past_due', 'canceled', 'incomplete');
create type usage_kind as enum ('reserve', 'confirm', 'release');
create type upload_status as enum ('pending', 'uploaded', 'rejected');
create type inspection_status as enum ('queued', 'processing', 'completed', 'completed_partial', 'failed');
create type inspection_result as enum ('high_risk', 'needs_review', 'no_issues');
create type approval_state as enum ('not_submitted', 'pending', 'approved', 'rejected');
create type job_status as enum ('queued', 'running', 'done', 'failed');
create type finding_severity as enum ('high', 'medium', 'low', 'info');
create type check_status as enum ('passed', 'not_completed', 'failed');
create type rule_status as enum ('draft', 'active', 'retired');
create type rule_version_status as enum ('draft', 'active', 'retired');

create table brokerages (
  id text primary key default 'br_' || gen_random_uuid(),
  name text not null,
  orn text,
  logo_url text,
  clerk_org_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table users (
  id text primary key default 'u_' || gen_random_uuid(),
  clerk_user_id text not null unique,
  email text,
  name text,
  brn text,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table memberships (
  id text primary key default 'mem_' || gen_random_uuid(),
  brokerage_id text references brokerages (id) on delete cascade,
  user_id text references users (id) on delete cascade,
  role member_role not null,
  status membership_status not null default 'active',
  invite_email text,
  invite_token text unique,
  invited_by_user_id text references users (id) on delete set null,
  invited_at timestamptz,
  expires_at timestamptz,
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_brokerage_required check (role = 'platform_admin' or brokerage_id is not null),
  constraint memberships_identity check (
    (status = 'invited' and user_id is null and invite_email is not null)
    or (status <> 'invited' and user_id is not null)
  )
);

create unique index memberships_brokerage_user_uniq on memberships (brokerage_id, user_id);
create unique index memberships_platform_admin_uniq on memberships (user_id) where role = 'platform_admin';
create unique index memberships_pending_invite_uniq on memberships (brokerage_id, lower(invite_email)) where status = 'invited';
create index memberships_brokerage_role_idx on memberships (brokerage_id, role) where status = 'active';
create index memberships_user_status_idx on memberships (user_id, status);

create table plans (
  id text primary key default 'plan_' || gen_random_uuid(),
  code text not null unique,
  name text not null,
  price_monthly numeric(10, 2) not null default 0,
  currency text not null default 'AED',
  check_limit integer not null,
  seat_limit integer not null,
  video_max_seconds integer not null default 60,
  history_days integer not null default 90,
  provider_price_id text,
  created_at timestamptz not null default now()
);

-- Product defaults; price ids are filled in from the payment provider configuration.
insert into plans (code, name, price_monthly, currency, check_limit, seat_limit, video_max_seconds, history_days)
values
  ('starter', 'Starter', 199.00, 'AED', 100, 3, 60, 90),
  ('professional', 'Professional', 599.00, 'AED', 500, 10, 60, 180),
  ('enterprise', 'Enterprise', 1499.00, 'AED', 2000, 50, 60, 365);

create table subscriptions (
  id text primary key default 'sub_' || gen_random_uuid(),
  brokerage_id text not null unique references brokerages (id) on delete cascade,
  plan_id text not null references plans (id),
  status subscription_status not null default 'active',
  period_start timestamptz not null,
  period_end timestamptz not null,
  provider text,
  provider_customer_id text,
  provider_subscription_id text unique,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subscriptions_provider_customer_idx on subscriptions (provider_customer_id);
create index subscriptions_plan_idx on subscriptions (plan_id);

create table uploads (
  id text primary key default 'up_' || gen_random_uuid(),
  brokerage_id text not null references brokerages (id) on delete cascade,
  object_key text not null unique,
  filename text not null,
  mime_type text not null,
  size_bytes bigint not null,
  status upload_status not null default 'pending',
  created_by text not null references users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index uploads_brokerage_created_idx on uploads (brokerage_id, created_at desc);

create table inspections (
  -- Set once retention has removed the advertisement content.
  content_purged_at timestamptz,
  id text primary key default 'ins_' || gen_random_uuid(),
  brokerage_id text not null references brokerages (id) on delete cascade,
  upload_id text not null references uploads (id),
  reference jsonb not null default '{}'::jsonb,
  status inspection_status not null default 'queued',
  stage text not null default 'validating',
  result inspection_result,
  error_code text,
  error_message text,
  file_hash text,
  created_by text not null references users (id),
  idempotency_key text not null,
  approval approval_state not null default 'not_submitted',
  approval_comment text,
  decided_by text references users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create unique index inspections_brokerage_idempotency_uniq on inspections (brokerage_id, idempotency_key);
create index inspections_brokerage_created_idx on inspections (brokerage_id, created_at desc);
create index inspections_brokerage_creator_idx on inspections (brokerage_id, created_by, created_at desc);
create index inspections_upload_idx on inspections (upload_id);

-- Append-only ledger. inspection_id is deferrable so the reservation can be written
-- before the inspection row inside the same transaction (see services/quota.ts).
create table usage_ledger (
  id text primary key default 'ul_' || gen_random_uuid(),
  brokerage_id text not null references brokerages (id) on delete cascade,
  inspection_id text references inspections (id) on delete cascade deferrable initially deferred,
  kind usage_kind not null,
  checks integer not null default 1,
  period_start timestamptz not null,
  period_end timestamptz not null,
  idempotency_key text,
  created_at timestamptz not null default now()
);

create unique index usage_ledger_idempotency_uniq on usage_ledger (brokerage_id, idempotency_key) where idempotency_key is not null;
-- A retry consumes another check, so an inspection may hold several reserve rows.
-- Confirming or releasing it is idempotent: at most one row of each kind per inspection.
create unique index usage_ledger_confirm_uniq on usage_ledger (inspection_id) where kind = 'confirm';
create unique index usage_ledger_release_uniq on usage_ledger (inspection_id) where kind = 'release';
create index usage_ledger_brokerage_created_idx on usage_ledger (brokerage_id, created_at desc);
create index usage_ledger_inspection_idx on usage_ledger (inspection_id);

create table jobs (
  id text primary key default 'job_' || gen_random_uuid(),
  inspection_id text not null unique references inspections (id) on delete cascade,
  status job_status not null default 'queued',
  attempts integer not null default 0,
  locked_at timestamptz,
  available_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index jobs_status_available_idx on jobs (status, available_at);

create table extractions (
  id text primary key default 'ext_' || gen_random_uuid(),
  inspection_id text not null references inspections (id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (inspection_id, kind)
);

create index extractions_inspection_idx on extractions (inspection_id);

create table findings (
  id text primary key default 'f_' || gen_random_uuid(),
  inspection_id text not null references inspections (id) on delete cascade,
  severity finding_severity not null,
  confidence numeric(3, 2) not null check (confidence >= 0 and confidence <= 1),
  evidence jsonb not null,
  rule_code text not null,
  rule_version integer not null,
  explanation text not null,
  correction text,
  needs_external_verification boolean not null default false,
  created_at timestamptz not null default now()
);

create index findings_inspection_idx on findings (inspection_id);

create table check_results (
  id text primary key default 'cr_' || gen_random_uuid(),
  inspection_id text not null references inspections (id) on delete cascade,
  key text not null,
  label text not null,
  status check_status not null,
  detail text,
  reason text,
  is_required boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  unique (inspection_id, key)
);

create index check_results_inspection_sort_idx on check_results (inspection_id, sort);

create table reports (
  id text primary key default 'rep_' || gen_random_uuid(),
  inspection_id text not null unique references inspections (id) on delete cascade,
  snapshot jsonb not null,
  pdf_object_key text not null,
  created_at timestamptz not null default now()
);

create index reports_inspection_idx on reports (inspection_id);

create table approval_events (
  id text primary key default 'ae_' || gen_random_uuid(),
  inspection_id text not null references inspections (id) on delete cascade,
  actor_user_id text references users (id) on delete set null,
  action text not null,
  comment text,
  created_at timestamptz not null default now()
);

create index approval_events_inspection_created_idx on approval_events (inspection_id, created_at);
create index approval_events_created_idx on approval_events (created_at desc);

create table audit_log (
  id text primary key default 'al_' || gen_random_uuid(),
  brokerage_id text references brokerages (id) on delete cascade,
  actor_user_id text references users (id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_brokerage_created_idx on audit_log (brokerage_id, created_at desc);
create index audit_log_actor_created_idx on audit_log (actor_user_id, created_at desc);
-- Idempotency for provider webhooks: one audit row per (provider, event id).
create unique index audit_log_webhook_event_uniq on audit_log (target_type, target_id) where target_type = 'webhook_event';

create table rules (
  id text primary key default 'r_' || gen_random_uuid(),
  code text not null unique,
  title text not null,
  description text not null default '',
  authority text not null,
  source_url text,
  effective_date date,
  last_reviewed date,
  reviewer text,
  applicability text not null default '',
  detection_method text not null default 'manual',
  severity finding_severity not null default 'medium',
  needs_external_verification boolean not null default false,
  status rule_status not null default 'draft',
  active_version integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table rule_versions (
  id text primary key default 'rv_' || gen_random_uuid(),
  rule_id text not null references rules (id) on delete cascade,
  version integer not null,
  title text not null,
  description text not null default '',
  authority text not null,
  source_url text,
  effective_date date,
  last_reviewed date,
  reviewer text,
  applicability text not null default '',
  detection_method text not null default 'manual',
  severity finding_severity not null default 'medium',
  needs_external_verification boolean not null default false,
  status rule_version_status not null default 'draft',
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  retired_at timestamptz,
  unique (rule_id, version)
);

create index rule_versions_rule_status_idx on rule_versions (rule_id, status);
create unique index rule_versions_one_active_uniq on rule_versions (rule_id) where status = 'active';

create table ai_usage (
  id text primary key default 'ai_' || gen_random_uuid(),
  inspection_id text references inspections (id) on delete cascade,
  brokerage_id text not null references brokerages (id) on delete cascade,
  model text not null,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);

create index ai_usage_brokerage_created_idx on ai_usage (brokerage_id, created_at desc);
create index ai_usage_inspection_idx on ai_usage (inspection_id);
create index ai_usage_created_idx on ai_usage (created_at desc);

-- Append-only tables: reports, approval events, audit rows and the usage ledger can be
-- inserted but never rewritten. Deleting them is only possible by dropping the row's
-- parent (no API route does that).
create function reject_row_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only and does not accept %', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger reports_immutable before update on reports
  for each row execute function reject_row_mutation();
-- Only the retention job may delete a report: it sets addycheck.retention for its transaction.
create trigger reports_no_delete before delete on reports
  for each row when (current_setting('addycheck.retention', true) is distinct from 'on')
  execute function reject_row_mutation();
create trigger approval_events_append_only before update or delete on approval_events
  for each row execute function reject_row_mutation();
create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function reject_row_mutation();
create trigger usage_ledger_append_only before update or delete on usage_ledger
  for each row execute function reject_row_mutation();
