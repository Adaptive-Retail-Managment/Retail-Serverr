// Integration tests MUST run against a dedicated test database, never the
// dev or production database. Loads test/.env.integration (gitignored) and
// forces DATABASE_URL to it. Runs after setup-env.ts in the jest setupFiles
// chain, before any Prisma client is instantiated.
//
// Safety guard: outside CI, the resolved DATABASE_URL must point at a
// database whose name contains "test". In CI the service container is an
// ephemeral throwaway, so the ambient DATABASE_URL is trusted instead.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(__dirname, '.env.integration');
const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    // The test database URL always wins for integration runs.
    process.env[key] = value;
  }
} else if (!isCI) {
  throw new Error(
    'Integration tests require apps/api/test/.env.integration (see .env.example). ' +
      'Refusing to run against an ambient DATABASE_URL outside CI.',
  );
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is not set — cannot run integration tests safely.');
}

let dbName = '';
let host = '';
try {
  const parsed = new URL(databaseUrl);
  host = parsed.hostname;
  dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] ?? '');
} catch {
  throw new Error(`DATABASE_URL is not a parseable URL: ${databaseUrl}`);
}

// Never run destructive integration setup against hosted/production-looking
// targets regardless of environment.
if (/neon\.tech|\.neon\.|supabase|amazonaws|render\.com|railway/i.test(host)) {
  throw new Error(`Refusing to run integration tests against hosted database host "${host}".`);
}

if (!isCI && !/test/i.test(dbName)) {
  throw new Error(
    `Refusing to run integration tests against database "${dbName}" — ` +
      'the name must contain "test" (or run in CI with an ephemeral database).',
  );
}
