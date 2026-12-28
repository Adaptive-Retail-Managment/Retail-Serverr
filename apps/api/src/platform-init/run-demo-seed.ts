import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { seedDemoEnvironment } from './platform-init';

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
 * CLI entry: `pnpm build && node dist/platform-init/run-demo-seed.js`
 * Idempotent — safe to run against any environment; it only inserts missing
 * demo businesses and never modifies or deletes existing data.
 *
 * WARNING: This creates demo data with "Demo" in the business name. Only run
 * this in demo environments, not production.
 */
async function main(): Promise<void> {
  loadEnvFiles();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (checked .env files and process env)');
  }

  // Safety check: require NODE_ENV=demo or explicit confirmation
  if (process.env.NODE_ENV !== 'demo' && process.env.FORCE_DEMO_SEED !== 'true') {
    console.error(
      'ERROR: Demo seed requires NODE_ENV=demo or FORCE_DEMO_SEED=true to prevent accidental production data creation.',
    );
    console.error('Run with: NODE_ENV=demo node dist/platform-init/run-demo-seed.js');
    console.error('Or: FORCE_DEMO_SEED=true node dist/platform-init/run-demo-seed.js');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const count = await seedDemoEnvironment(prisma);
    process.stdout.write(`Demo environment seeded: ${count} demo businesses created\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Demo environment seed failed:', error);
  process.exitCode = 1;
});
