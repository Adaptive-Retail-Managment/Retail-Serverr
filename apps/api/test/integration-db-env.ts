// Integration tests MUST run against the dedicated test database, never the
// dev database. Loads test/.env.integration (gitignored) and forces
// DATABASE_URL to it. Runs after setup-env.ts in the jest setupFiles chain,
// before any Prisma client is instantiated.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(__dirname, '.env.integration');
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
}
