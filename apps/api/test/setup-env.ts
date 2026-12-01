// Deterministic defaults for tests. Real values from the shell/CI always win.
//
// DATABASE_URL is intentionally not given a fallback here — it must be
// supplied via the shell environment or a local .env file (see .env.example).
// Hardcoding credentials in source, even as a fallback, would expose them in
// version control. Set DATABASE_URL before running integration tests:
//   cp .env.example .env   # then fill in your password
//   export $(grep -v '^#' .env | xargs)
//
// We load it here (before any module imports) because Prisma's native Windows
// query engine reads DATABASE_URL from the OS environment at DLL load time —
// before NestJS ConfigModule has a chance to populate process.env.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnvFile(...paths: string[]): void {
  for (const p of paths) {
    const abs = resolve(__dirname, p);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      // Shell/CI values always win — only set if not already defined.
      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
    break; // stop at first file found
  }
}

// Load from apps/api/.env first, then repo root .env — mirroring ConfigModule.
// Note: __dirname here is apps/api/test/, so repo root is ../../../.env
loadEnvFile('.env', '../../../.env');

process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS ?? 'http://localhost:5173';
process.env.APP_VERSION = process.env.APP_VERSION ?? 'test';
process.env.READINESS_TIMEOUT_MS = process.env.READINESS_TIMEOUT_MS ?? '3000';
