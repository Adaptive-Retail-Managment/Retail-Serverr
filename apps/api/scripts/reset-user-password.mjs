#!/usr/bin/env node
/**
 * Admin password reset — manual operator tool, run on the API host only:
 *
 *   node --env-file-if-exists=../../.env scripts/reset-user-password.mjs <email> --password-stdin
 *
 * Reads the new password from stdin (never pass it as an argv — argv is
 * visible in process listings and shell history). Hashes with the same
 * argon2id + PASSWORD_PEPPER parameters as PasswordService, updates
 * UserCredential, revokes all existing sessions, and writes an audit event.
 */
import { createInterface } from 'node:readline';
import argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';

const email = process.argv
  .slice(2)
  .find((a) => !a.startsWith('--'))
  ?.trim()
  .toLowerCase();
const useStdin = process.argv.includes('--password-stdin');

if (!email || !useStdin) {
  console.error('Usage: reset-user-password.mjs <email> --password-stdin');
  console.error('       (password is read from stdin, not argv)');
  process.exit(2);
}

async function readSecret(prompt) {
  // Non-TTY (piped) stdin: read all of stdin once — creating a second
  // readline interface after the first closes loses buffered piped input.
  if (!process.stdin.isTTY) {
    let data = '';
    for await (const chunk of process.stdin) data += chunk;
    return data.replace(/\r?\n$/, '');
  }
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

const password = (await readSecret('New password: ')).trim();
if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}
if (process.stdin.isTTY) {
  const confirm = await readSecret('Confirm password: ');
  if (password !== confirm) {
    console.error('Passwords do not match.');
    process.exit(1);
  }
}

const pepper = process.env.PASSWORD_PEPPER ?? 'change-this-in-production';
const passwordHash = await argon2.hash(password + pepper, {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
});

const prisma = new PrismaClient();
try {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });
  if (!user) {
    console.error(`No user found with email ${email}.`);
    process.exit(1);
  }

  await prisma.$transaction(async (tx) => {
    await tx.userCredential.upsert({
      where: { userId: user.id },
      create: { userId: user.id, passwordHash, algorithm: 'argon2id', pepperVersion: 1 },
      update: { passwordHash, algorithm: 'argon2id', pepperVersion: 1, changedAt: new Date() },
    });
    // Invalidate all existing sessions — a password reset must force re-login.
    await tx.userSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.auditEvent.create({
      data: {
        actorType: 'SYSTEM',
        actorUserId: user.id,
        action: 'platform.user.password_reset',
        targetType: 'User',
        targetId: user.id,
        outcome: 'SUCCESS',
        metadata: { via: 'admin-reset-script' },
      },
    });
  });

  console.log(`Password updated for ${email}. All existing sessions revoked.`);
} finally {
  await prisma.$disconnect();
}
