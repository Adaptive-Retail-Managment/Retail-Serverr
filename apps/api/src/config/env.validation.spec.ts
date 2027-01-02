import { validateEnv } from './env.validation';

const validDatabaseUrl = 'postgresql://arp:secret@localhost:5432/adaptive_retail?schema=public';

describe('validateEnv', () => {
  it('applies safe development defaults', () => {
    const env = validateEnv({ DATABASE_URL: validDatabaseUrl });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.READINESS_TIMEOUT_MS).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173']);
  });

  it('coerces numeric values and splits comma-separated origins', () => {
    const env = validateEnv({
      DATABASE_URL: validDatabaseUrl,
      PORT: '4100',
      READINESS_TIMEOUT_MS: '1500',
      CORS_ORIGINS: 'http://localhost:5173, https://admin.example.com',
      APP_VERSION: '1.2.3',
    });

    expect(env.PORT).toBe(4100);
    expect(env.READINESS_TIMEOUT_MS).toBe(1500);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173', 'https://admin.example.com']);
    expect(env.APP_VERSION).toBe('1.2.3');
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-PostgreSQL DATABASE_URL', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /PostgreSQL connection string/,
    );
  });

  it('rejects an out-of-range port', () => {
    expect(() => validateEnv({ DATABASE_URL: validDatabaseUrl, PORT: '70000' })).toThrow(/PORT/);
  });

  it('rejects invalid CORS origins', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: validDatabaseUrl, CORS_ORIGINS: 'not-a-url' }),
    ).toThrow(/CORS_ORIGINS/);
  });

  describe('production secrets', () => {
    const prodEnv = { DATABASE_URL: validDatabaseUrl, NODE_ENV: 'production' };

    it('rejects production startup when secrets are missing (defaults applied)', () => {
      expect(() => validateEnv(prodEnv)).toThrow(/JWT_SECRET/);
      expect(() => validateEnv(prodEnv)).toThrow(/PASSWORD_PEPPER/);
    });

    it('rejects production startup when secrets equal the insecure default', () => {
      expect(() =>
        validateEnv({
          ...prodEnv,
          JWT_SECRET: 'change-this-in-production',
          PASSWORD_PEPPER: 'change-this-in-production',
        }),
      ).toThrow(/JWT_SECRET/);
    });

    it('rejects production secrets that are too short', () => {
      expect(() =>
        validateEnv({ ...prodEnv, JWT_SECRET: 'x'.repeat(31), PASSWORD_PEPPER: 'y'.repeat(20) }),
      ).toThrow(/JWT_SECRET/);
      expect(() =>
        validateEnv({ ...prodEnv, JWT_SECRET: 'x'.repeat(32), PASSWORD_PEPPER: 'y'.repeat(15) }),
      ).toThrow(/PASSWORD_PEPPER/);
    });

    it('accepts production startup with strong unique secrets', () => {
      const env = validateEnv({
        ...prodEnv,
        JWT_SECRET: 'a'.repeat(64),
        PASSWORD_PEPPER: 'b'.repeat(32),
        BREVO_API_KEY: 'x'.repeat(32),
        BREVO_SENDER_EMAIL: 'noreply@example.com',
        APP_BASE_URL: 'https://app.example.com',
      });
      expect(env.NODE_ENV).toBe('production');
    });

    it('rejects a localhost or HTTP APP_BASE_URL in production', () => {
      const productionConfig = {
        ...prodEnv,
        JWT_SECRET: 'a'.repeat(64),
        PASSWORD_PEPPER: 'b'.repeat(32),
        BREVO_API_KEY: 'x'.repeat(32),
        BREVO_SENDER_EMAIL: 'noreply@example.com',
      };

      expect(() =>
        validateEnv({ ...productionConfig, APP_BASE_URL: 'http://localhost:5173' }),
      ).toThrow(/APP_BASE_URL/);
      expect(() =>
        validateEnv({ ...productionConfig, APP_BASE_URL: 'http://app.example.com' }),
      ).toThrow(/APP_BASE_URL/);
    });

    it('falls back to APP_PUBLIC_URL when APP_BASE_URL is unset', () => {
      const env = validateEnv({
        ...prodEnv,
        JWT_SECRET: 'a'.repeat(64),
        PASSWORD_PEPPER: 'b'.repeat(32),
        BREVO_API_KEY: 'x'.repeat(32),
        BREVO_SENDER_EMAIL: 'noreply@example.com',
        APP_PUBLIC_URL: 'https://app.example.com',
      });
      expect(env.APP_BASE_URL).toBe('https://app.example.com');
    });

    it('rejects production startup when neither app URL is a public HTTPS URL', () => {
      expect(() =>
        validateEnv({
          ...prodEnv,
          JWT_SECRET: 'a'.repeat(64),
          PASSWORD_PEPPER: 'b'.repeat(32),
          BREVO_API_KEY: 'x'.repeat(32),
          BREVO_SENDER_EMAIL: 'noreply@example.com',
          APP_PUBLIC_URL: 'http://localhost:5173',
        }),
      ).toThrow(/APP_BASE_URL/);
    });

    it('still allows insecure defaults outside production', () => {
      const env = validateEnv({ DATABASE_URL: validDatabaseUrl, NODE_ENV: 'test' });
      expect(env.JWT_SECRET).toBe('change-this-in-production');
    });
  });
});
