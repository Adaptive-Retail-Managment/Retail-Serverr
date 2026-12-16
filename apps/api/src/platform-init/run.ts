import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ensurePlatformInitialized } from './platform-init';

/**
 * Minimal .env loader — mirrors ConfigModule's envFilePath order
 * (apps/api/.env then repo-root .env) without adding a dependency.
 * Existing process.env values always win.
 */
function loadEnvFiles(): void {
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(candidate)) continue;
    for (const line of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

/**
 * CLI entry: `pnpm build && node dist/platform-init/run.js`
 * Idempotent — safe to run against any environment; it only inserts missing
 * catalog rows and never modifies or deletes existing data.
 */
async function main(): Promise<void> {
  loadEnvFiles();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (checked .env files and process env)');
  }
  const prisma = new PrismaClient();
  try {
    const result = await ensurePlatformInitialized(prisma);
    process.stdout.write(`Platform initialization complete: ${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Platform initialization failed:', error);
  process.exitCode = 1;
});
