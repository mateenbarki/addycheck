import type { FastifyInstance } from 'fastify';

import { requireTenant, requireTenantMember } from '../auth/clerk.js';
import { pool, query } from '../db/pool.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { getUsage } from '../services/quota.js';
import type { UsageSummary } from '../types.js';

interface CountsRow {
  inspections: string;
  high_risk: string;
  needs_review: string;
  no_issues: string;
}

interface RecentRow {
  id: string;
  inspection_id: string;
  action: string;
  comment: string | null;
  created_at: string | Date;
  actor_name: string | null;
  filename: string;
}

interface DashboardResponse {
  counts: { inspections: number; issuesDetected: number; needsReview: number; noIssues: number };
  usage: UsageSummary;
  recent: Array<{
    id: string;
    inspectionId: string;
    fileName: string;
    action: string;
    actorName: string | null;
    message: string;
    at: string;
  }>;
}

const MESSAGES: Record<string, string> = {
  'inspection.submitted': 'Submitted for approval',
  'inspection.approved': 'Approved internally by brokerage',
  'inspection.rejected': 'Rejected internally by brokerage',
  'inspection.retried': 'Sent back for checking',
};

export default async function dashboardRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.get(
    '/',
    { preHandler: [opts.auth, requireTenantMember] },
    async (request): Promise<DashboardResponse> => {
      const membership = requireTenant(request);
      // Agents only ever see their own inspections, on every read path.
      const agentScope = membership.role === 'agent' ? 'and i.created_by = $2' : '';
      const scopeParams: unknown[] = [membership.brokerageId];
      if (membership.role === 'agent') scopeParams.push(membership.userId);

      const counts = await query<CountsRow>(
        `select count(*)::text as inspections,
                count(*) filter (where i.result = 'high_risk')::text as high_risk,
                count(*) filter (where i.result = 'needs_review')::text as needs_review,
                count(*) filter (where i.result = 'no_issues')::text as no_issues
           from inspections i
          where i.brokerage_id = $1 ${agentScope}`,
        scopeParams,
      );
      const row = counts[0];

      const recent = await query<RecentRow>(
        `select ae.id, ae.inspection_id, ae.action, ae.comment, ae.created_at,
                actor.name as actor_name, u.filename
           from approval_events ae
           join inspections i on i.id = ae.inspection_id
           join uploads u on u.id = i.upload_id
           left join users actor on actor.id = ae.actor_user_id
          where i.brokerage_id = $1 ${agentScope}
          order by ae.created_at desc
          limit 10`,
        scopeParams,
      );

      return {
        counts: {
          inspections: Number(row?.inspections ?? '0'),
          issuesDetected: Number(row?.high_risk ?? '0'),
          needsReview: Number(row?.needs_review ?? '0'),
          noIssues: Number(row?.no_issues ?? '0'),
        },
        usage: await getUsage(pool, membership.brokerageId),
        recent: recent.map((item) => ({
          id: item.id,
          inspectionId: item.inspection_id,
          fileName: item.filename,
          action: item.action,
          actorName: item.actor_name,
          message: MESSAGES[item.action] ?? item.action,
          at: new Date(item.created_at).toISOString(),
        })),
      };
    },
  );
}
