import { createClerkClient } from '@clerk/backend';

import { env } from '../config/env.js';
import type { Role } from '../types.js';

/**
 * Clerk organisation invitations. Best effort only: the membership invitation row in our
 * database is the source of truth, so a Clerk failure never blocks the request.
 */
export async function createOrganizationInvitation(input: {
  clerkOrgId: string | null;
  email: string;
  role: Role;
  redirectUrl: string;
}): Promise<boolean> {
  if (!env.clerkSecretKey || !input.clerkOrgId) return false;
  try {
    const client = createClerkClient({ secretKey: env.clerkSecretKey });
    await client.organizations.createOrganizationInvitation({
      organizationId: input.clerkOrgId,
      emailAddress: input.email,
      redirectUrl: input.redirectUrl,
      role: input.role === 'agent' ? 'org:member' : 'org:admin',
    });
    return true;
  } catch (error) {
    console.warn(`[clerk] organisation invitation failed: ${(error as Error).message}`);
    return false;
  }
}
