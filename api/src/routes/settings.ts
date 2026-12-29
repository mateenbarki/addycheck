import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { requireRole, requireTenant, requireTenantMember } from '../auth/clerk.js';
import { pool, queryOne } from '../db/pool.js';
import { notFound } from '../http/errors.js';
import type { AuthedRouteOptions } from '../http/route-options.js';
import { recordAudit } from '../services/audit.js';
import { getUsage } from '../services/quota.js';
import { ensureSubscription, planSummary } from '../services/subscriptions.js';
import type { PlanSummary, UsageSummary } from '../types.js';

const settingsSchema = z.object({
  brokerage: z
    .object({
      name: z.string().trim().min(2).max(200).optional(),
      orn: z.string().trim().max(40).nullable().optional(),
      logoUrl: z.string().trim().url().max(1000).nullable().optional(),
    })
    .optional(),
  profile: z
    .object({
      name: z.string().trim().min(2).max(200).optional(),
      brn: z.string().trim().max(40).nullable().optional(),
    })
    .optional(),
});

export interface SettingsResponse {
  brokerage: { id: string; name: string; orn: string | null; logoUrl: string | null };
  profile: { name: string | null; email: string | null; brn: string | null };
  plan: PlanSummary;
  retention: { days: number; notice: string };
  usage: UsageSummary;
}

interface BrokerageRow {
  id: string;
  name: string;
  orn: string | null;
  logo_url: string | null;
}

interface ProfileRow {
  name: string | null;
  email: string | null;
  brn: string | null;
}

async function loadSettings(brokerageId: string, userId: string): Promise<SettingsResponse> {
  const brokerage = await queryOne<BrokerageRow>(
    'select id, name, orn, logo_url from brokerages where id = $1',
    [brokerageId],
  );
  if (!brokerage) throw notFound('Brokerage not found.');
  const profile = await queryOne<ProfileRow>('select name, email, brn from users where id = $1', [
    userId,
  ]);
  const subscription = await ensureSubscription(pool, brokerageId);
  const plan = planSummary(subscription);
  return {
    brokerage: {
      id: brokerage.id,
      name: brokerage.name,
      orn: brokerage.orn,
      logoUrl: brokerage.logo_url,
    },
    profile: { name: profile?.name ?? null, email: profile?.email ?? null, brn: profile?.brn ?? null },
    plan,
    retention: {
      days: plan.historyDays,
      notice: `Ad files and reports are kept for ${plan.historyDays} days on the ${plan.name} plan, then permanently deleted.`,
    },
    usage: await getUsage(pool, brokerageId),
  };
}

export default async function settingsRoutes(
  app: FastifyInstance,
  opts: AuthedRouteOptions,
): Promise<void> {
  app.get('/', { preHandler: [opts.auth, requireTenantMember] }, async (request): Promise<SettingsResponse> => {
    const membership = requireTenant(request);
    return loadSettings(membership.brokerageId, membership.userId);
  });

  app.patch(
    '/',
    { preHandler: [opts.auth, requireRole('owner')] },
    async (request): Promise<SettingsResponse> => {
      const membership = requireTenant(request);
      const body = settingsSchema.parse(request.body);

      const brokerageSets: string[] = [];
      const brokerageParams: unknown[] = [membership.brokerageId];
      const brokerage = body.brokerage ?? {};
      if (brokerage.name !== undefined) {
        brokerageParams.push(brokerage.name);
        brokerageSets.push(`name = $${brokerageParams.length}`);
      }
      if (brokerage.orn !== undefined) {
        brokerageParams.push(brokerage.orn);
        brokerageSets.push(`orn = $${brokerageParams.length}`);
      }
      if (brokerage.logoUrl !== undefined) {
        brokerageParams.push(brokerage.logoUrl);
        brokerageSets.push(`logo_url = $${brokerageParams.length}`);
      }
      if (brokerageSets.length > 0) {
        await pool.query(
          `update brokerages set ${brokerageSets.join(', ')}, updated_at = now() where id = $1`,
          brokerageParams,
        );
      }

      const profileSets: string[] = [];
      const profileParams: unknown[] = [membership.userId];
      const profile = body.profile ?? {};
      if (profile.name !== undefined) {
        profileParams.push(profile.name);
        profileSets.push(`name = $${profileParams.length}`);
      }
      if (profile.brn !== undefined) {
        profileParams.push(profile.brn);
        profileSets.push(`brn = $${profileParams.length}`);
      }
      if (profileSets.length > 0) {
        await pool.query(
          `update users set ${profileSets.join(', ')}, updated_at = now() where id = $1`,
          profileParams,
        );
      }

      await recordAudit(pool, {
        brokerageId: membership.brokerageId,
        actorUserId: membership.userId,
        action: 'settings.updated',
        targetType: 'brokerage',
        targetId: membership.brokerageId,
        metadata: {
          brokerage: Object.keys(brokerage),
          profile: Object.keys(profile),
        },
      });

      return loadSettings(membership.brokerageId, membership.userId);
    },
  );
}
