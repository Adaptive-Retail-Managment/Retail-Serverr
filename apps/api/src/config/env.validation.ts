import { z } from 'zod';

function isAbsoluteUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

const csvOrigins = z
  .string()
  .default('http://localhost:5173')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(
    z
      .array(z.string().refine(isAbsoluteUrl, 'Must be an absolute URL'))
      .min(1, 'At least one CORS origin is required'),
  );

const INSECURE_DEFAULT_SECRET = 'change-this-in-production';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_VERSION: z.string().min(1).default('0.0.0'),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine(
        (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
        'DATABASE_URL must be a PostgreSQL connection string',
      ),
    READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(3000),
    CORS_ORIGINS: csvOrigins,
    JWT_SECRET: z.string().min(32).default('change-this-in-production'),
    JWT_ACCESS_EXPIRY: z.coerce.number().int().min(60).default(900),
    PASSWORD_PEPPER: z.string().min(16).default('change-this-in-production'),
    // Chapa payment provider — optional until billing.provider is 'chapa'.
    CHAPA_SECRET_KEY: z.string().optional(),
    CHAPA_BASE_URL: z.string().url().optional(),
    CHAPA_WEBHOOK_SECRET: z.string().optional(),
    // Public URLs used to build Chapa callback/return links.
    API_PUBLIC_URL: z.string().url().optional(),
    APP_PUBLIC_URL: z.string().url().optional(),
    // Email (Brevo / Sendinblue). APP_BASE_URL is the canonical public app
    // URL for auth/email links; APP_PUBLIC_URL (Chapa links) is accepted as
    // a fallback so existing deployments don't need a second variable.
    APP_BASE_URL: z.string().url().optional(),
    BREVO_API_KEY: z.string().min(1).default(''),
    BREVO_SENDER_EMAIL: z.string().email().default(''),
    BREVO_SENDER_NAME: z.string().min(1).default('Adaptive Retail'),
    // Local disk directory for uploaded expense receipts (images/PDF).
    UPLOAD_DIR: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    // Development/test keep the documented defaults; production must provide
    // real secrets. The insecure default is rejected whether it came from a
    // missing variable (default applied) or was set explicitly.
    if (env.NODE_ENV !== 'production') return;

    const appBaseUrlRaw = env.APP_BASE_URL ?? env.APP_PUBLIC_URL;
    if (!appBaseUrlRaw) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_BASE_URL'],
        message: 'APP_BASE_URL (or APP_PUBLIC_URL) must be a public HTTPS URL in production',
      });
    } else {
      try {
        const appBaseUrl = new URL(appBaseUrlRaw);
        const isLocalhost = ['localhost', '127.0.0.1', '::1'].includes(appBaseUrl.hostname);
        if (isLocalhost || appBaseUrl.protocol !== 'https:') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['APP_BASE_URL'],
            message: 'APP_BASE_URL must be a public HTTPS URL in production',
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['APP_BASE_URL'],
          message: 'APP_BASE_URL must be an absolute URL',
        });
      }
    }

    if (env.JWT_SECRET === INSECURE_DEFAULT_SECRET || env.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must be a unique secret of at least 32 characters',
      });
    }
    if (env.PASSWORD_PEPPER === INSECURE_DEFAULT_SECRET || env.PASSWORD_PEPPER.length < 16) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PASSWORD_PEPPER'],
        message: 'PASSWORD_PEPPER must be a unique secret of at least 16 characters',
      });
    }
    if (!env.BREVO_API_KEY || env.BREVO_API_KEY.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BREVO_API_KEY'],
        message: 'BREVO_API_KEY is required in production',
      });
    }
    if (!env.BREVO_SENDER_EMAIL || env.BREVO_SENDER_EMAIL.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BREVO_SENDER_EMAIL'],
        message: 'BREVO_SENDER_EMAIL is required in production',
      });
    }
  })
  .transform((env) => ({
    ...env,
    // Resolve the effective public app URL once: explicit APP_BASE_URL wins,
    // then APP_PUBLIC_URL, then the local dev default.
    APP_BASE_URL: env.APP_BASE_URL ?? env.APP_PUBLIC_URL ?? 'http://localhost:5173',
  }));

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Fail-fast validation used by ConfigModule. The process must not start with a
 * missing or malformed configuration: every later module assumes these values.
 */
export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}
