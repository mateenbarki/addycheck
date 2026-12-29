import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireAuthContext, requireRole } from '../auth/clerk.js';
import { pool, query, withTransaction } from '../db/pool.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { currentPeriod } from '../services/subscriptions.js';
import {
  activateRule,
  createRule,
  listRules,
  retireRule,
  updateRuleDraft,
} from '../services/rules.js';
import { ruleInputSchema, rulePatchSchema, type RuleApi } from '../services/rule-model.js';

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(100) });

interface UsageTotalsRow {
  ai_cost_usd: string;
  tokens_in: string;
  tokens_out: string;
  inspections: string;
}

interface UsageByModelRow {
  model: string;
  calls: string;
  tokens: string;
  cost_usd: string;
}

export interface AdminUsageResponse {
  periodStart: string;
  periodEnd: string;
  aiCostUsd: number;
  tokensIn: number;
  tokensOut: number;
  inspections: number;
  byModel: Array<{ model: string; calls: number; tokens: number; costUsd: number }>;
}

export default async function adminRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  const platformAdmin = [opts.auth, requireRole('platform_admin')];

  app.get('/rules', { preHandler: platformAdmin }, async (): Promise<{ rules: RuleApi[] }> => {
    return { rules: await listRules(pool) };
  });

  app.post(
    '/rules',
    { preHandler: platformAdmin },
    async (request): Promise<RuleApi> => {
      const auth = requireAuthContext(request);
      const body = ruleInputSchema.parse(request.body);
      return withTransaction((client) => createRule(client, body, auth.clerkUserId));
    },
  );

  app.patch(
    '/rules/:id',
    { preHandler: platformAdmin },
    async (request): Promise<RuleApi> => {
      const auth = requireAuthContext(request);
      const params = idParamsSchema.parse(request.params);
      const patch = rulePatchSchema.parse(request.body);
      return withTransaction((client) => updateRuleDraft(client, params.id, patch, auth.clerkUserId));
    },
  );

  app.post(
    '/rules/:id/activate',
    { preHandler: platformAdmin },
    async (request): Promise<RuleApi> => {
      const auth = requireAuthContext(request);
      const params = idParamsSchema.parse(request.params);
      return withTransaction((client) => activateRule(client, params.id, auth.clerkUserId));
    },
  );

  app.post(
    '/rules/:id/retire',
    { preHandler: platformAdmin },
    async (request): Promise<RuleApi> => {
      const auth = requireAuthContext(request);
      const params = idParamsSchema.parse(request.params);
      return withTransaction((client) => retireRule(client, params.id, auth.clerkUserId));
    },
  );

  app.get(
    '/usage',
    { preHandler: platformAdmin },
    async (): Promise<AdminUsageResponse> => {
      const period = currentPeriod();
      const [totals, byModel] = await Promise.all([
        query<UsageTotalsRow>(
          `select coalesce(sum(cost_usd), 0)::text as ai_cost_usd,
                  coalesce(sum(tokens_in), 0)::text as tokens_in,
                  coalesce(sum(tokens_out), 0)::text as tokens_out,
                  count(distinct inspection_id)::text as inspections
             from ai_usage
            where created_at >= $1 and created_at < $2`,
          [period.start, period.end],
        ),
        query<UsageByModelRow>(
          `select model,
                  count(*)::text as calls,
                  coalesce(sum(tokens_in + tokens_out), 0)::text as tokens,
                  coalesce(sum(cost_usd), 0)::text as cost_usd
             from ai_usage
            where created_at >= $1 and created_at < $2
            group by model
            order by calls desc`,
          [period.start, period.end],
        ),
      ]);
      const row = totals[0];
      return {
        periodStart: period.start.toISOString(),
        periodEnd: period.end.toISOString(),
        aiCostUsd: Number(row?.ai_cost_usd ?? '0'),
        tokensIn: Number(row?.tokens_in ?? '0'),
        tokensOut: Number(row?.tokens_out ?? '0'),
        inspections: Number(row?.inspections ?? '0'),
        byModel: byModel.map((item) => ({
          model: item.model,
          calls: Number(item.calls),
          tokens: Number(item.tokens),
          costUsd: Number(item.cost_usd),
        })),
      };
    },
  );
}
