/**
 * Typed view of process.env.
 *
 * Every optional integration is `null` when it is not configured, so callers can answer
 * `setup_required` instead of failing at boot or, worse, pretending the integration works.
 */

export type NodeEnv = 'development' | 'test' | 'production';
export type PaymentProviderName = 'stripe';

export interface StorageEnv {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  endpoint: string;
  publicBaseUrl: string | null;
}

export interface EmailEnv {
  resendApiKey: string | null;
  fromAddress: string;
}

export interface RateLimitEnv {
  window: string;
  max: number;
  uploadMax: number;
  inspectionMax: number;
}

export interface Env {
  nodeEnv: NodeEnv;
  isProduction: boolean;
  port: number;
  databaseUrl: string | null;
  frontendOrigins: string[];
  clerkSecretKey: string | null;
  clerkWebhookSecret: string | null;
  platformAdminEmails: string[];
  storage: StorageEnv | null;
  geminiApiKey: string | null;
  geminiModel: string;
  paymentProvider: PaymentProviderName | null;
  stripeSecretKey: string | null;
  stripeWebhookSecret: string | null;
  stripePriceIds: Record<string, string>;
  email: EmailEnv;
  rateLimit: RateLimitEnv;
}

type EnvSource = Record<string, string | undefined>;

function readString(source: EnvSource, name: string): string | null {
  const value = source[name];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readInt(source: EnvSource, name: string, fallback: number): number {
  const raw = readString(source, name);
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readList(source: EnvSource, name: string): string[] {
  const raw = readString(source, name);
  if (raw === null) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function readNodeEnv(source: EnvSource): NodeEnv {
  const raw = readString(source, 'NODE_ENV');
  if (raw === 'production' || raw === 'test') return raw;
  return 'development';
}

function readStorage(source: EnvSource): StorageEnv | null {
  const accountId = readString(source, 'R2_ACCOUNT_ID');
  const accessKeyId = readString(source, 'R2_ACCESS_KEY_ID');
  const secretAccessKey = readString(source, 'R2_SECRET_ACCESS_KEY');
  const bucket = readString(source, 'R2_BUCKET');
  const endpoint = readString(source, 'R2_ENDPOINT') ?? (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : null);
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !endpoint) return null;
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    endpoint,
    publicBaseUrl: readString(source, 'R2_PUBLIC_BASE_URL'),
  };
}

function readPaymentProvider(source: EnvSource): PaymentProviderName | null {
  const raw = readString(source, 'PAYMENT_PROVIDER')?.toLowerCase() ?? null;
  if (raw === 'stripe') return 'stripe';
  return null;
}

function readStripePriceIds(source: EnvSource): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const code of ['starter', 'professional', 'enterprise']) {
    const value = readString(source, `STRIPE_PRICE_${code.toUpperCase()}`);
    if (value) ids[code] = value;
  }
  return ids;
}

export function readEnv(source: EnvSource = process.env): Env {
  const nodeEnv = readNodeEnv(source);
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: readInt(source, 'PORT', 8080),
    databaseUrl: readString(source, 'DATABASE_URL'),
    frontendOrigins: readList(source, 'FRONTEND_ORIGINS'),
    clerkSecretKey: readString(source, 'CLERK_SECRET_KEY'),
    clerkWebhookSecret: readString(source, 'CLERK_WEBHOOK_SECRET'),
    platformAdminEmails: readList(source, 'PLATFORM_ADMIN_EMAILS').map((email) => email.toLowerCase()),
    storage: readStorage(source),
    geminiApiKey: readString(source, 'GEMINI_API_KEY'),
    geminiModel: readString(source, 'GEMINI_MODEL') ?? 'gemini-2.0-flash',
    paymentProvider: readPaymentProvider(source),
    stripeSecretKey: readString(source, 'STRIPE_SECRET_KEY'),
    stripeWebhookSecret: readString(source, 'STRIPE_WEBHOOK_SECRET'),
    stripePriceIds: readStripePriceIds(source),
    email: {
      resendApiKey: readString(source, 'RESEND_API_KEY'),
      fromAddress: readString(source, 'EMAIL_FROM') ?? 'no-reply@addycheck.app',
    },
    rateLimit: {
      window: readString(source, 'RATE_LIMIT_WINDOW') ?? '1 minute',
      max: readInt(source, 'RATE_LIMIT_MAX', 240),
      uploadMax: readInt(source, 'RATE_LIMIT_UPLOAD_MAX', 20),
      inspectionMax: readInt(source, 'RATE_LIMIT_INSPECTION_MAX', 60),
    },
  };
}

export const env: Env = readEnv();

/** True only when every named environment variable is present and non-empty. */
export function isConfigured(names: string[], source: EnvSource = process.env): boolean {
  return names.every((name) => {
    const value = source[name];
    return typeof value === 'string' && value.trim().length > 0;
  });
}
