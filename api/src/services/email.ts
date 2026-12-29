import { env } from '../config/env.js';

/**
 * Transactional email for team invitations. Optional: when no provider is configured the
 * invitation row is still created (the owner can copy the link) and nothing is faked.
 */

export interface InvitationEmailInput {
  to: string;
  brokerageName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
  expiresAt: string;
}

export function isEmailConfigured(): boolean {
  return env.email.resendApiKey !== null;
}

/** Best effort: never throws and never blocks an invitation. */
export async function sendInvitationEmail(input: InvitationEmailInput): Promise<boolean> {
  const apiKey = env.email.resendApiKey;
  if (!apiKey) {
    console.info('[email] invitation created without sending mail: no email provider configured');
    return false;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: env.email.fromAddress,
        to: [input.to],
        subject: `${input.inviterName} invited you to ${input.brokerageName} on Addycheck`,
        text: [
          `${input.inviterName} invited you to join ${input.brokerageName} on Addycheck as ${input.role}.`,
          `Open this link to accept: ${input.inviteUrl}`,
          `The invitation expires on ${input.expiresAt}.`,
          'Addycheck is a pre-publication compliance aid, not official DLD certification.',
        ].join('\n\n'),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(`[email] provider rejected invitation email: status ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    console.warn(`[email] invitation email failed: ${(error as Error).message}`);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
