#!/usr/bin/env node
/**
 * Platform Owner provisioning — the ONLY supported way to create the first
 * (or additional) PLATFORM_OWNER accounts. There is intentionally no public
 * or business-level API for this; run it manually on the API host:
 *
 *   node --env-file-if-exists=../../.env scripts/provision-platform-owner.mjs <email>
 *   node --env-file-if-exists=../../.env scripts/provision-platform-owner.mjs <email> --revoke
 *
 * Requires DATABASE_URL (repo-root .env). Idempotent: granting an existing
 * platform owner is a no-op; revoking a non-owner exits non-zero.
 */
import { PrismaClient } from '@prisma/client';

const args = process.argv.slice(2);
const email = args
  .find((a) => !a.startsWith('--'))
  ?.trim()
  .toLowerCase();
const revoke = args.includes('--revoke');

if (!email) {
  console.error('Usage: provision-platform-owner.mjs <email> [--revoke]');
  process.exit(2);
}

const prisma = new PrismaClient();

try {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, status: true, platformRoleId: true },
  });
  if (!user) {
    console.error(`No user found with email ${email}. Register the account first.`);
    process.exit(1);
  }

  const role = await prisma.role.findFirst({
    where: { code: 'PLATFORM_OWNER', businessId: null, isSystem: true },
    select: { id: true },
  });
  if (!role) {
    console.error('PLATFORM_OWNER system role not found — run platform init first.');
    process.exit(1);
  }

  if (revoke) {
    if (!user.platformRoleId) {
      console.error(`${email} has no platform role — nothing to revoke.`);
      process.exit(1);
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { platformRoleId: null, platformRoleGrantedAt: null, platformRoleGrantedById: null },
    });
    await prisma.auditEvent.create({
      data: {
        actorType: 'SYSTEM',
        action: 'platform.user.platform_role_revoked',
        targetType: 'User',
        targetId: user.id,
        outcome: 'SUCCESS',
        metadata: { targetEmail: user.email, via: 'provisioning-script' },
      },
    });
    console.log(`Revoked PLATFORM_OWNER from ${email}.`);
  } else {
    if (user.platformRoleId === role.id) {
      console.log(`${email} is already a PLATFORM_OWNER — no change.`);
    } else {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          platformRoleId: role.id,
          platformRoleGrantedAt: new Date(),
          platformRoleGrantedById: null, // bootstrap grant — no actor user
        },
      });
      await prisma.auditEvent.create({
        data: {
          actorType: 'SYSTEM',
          actorUserId: user.id,
          action: 'platform.user.platform_role_granted',
          targetType: 'User',
          targetId: user.id,
          outcome: 'SUCCESS',
          metadata: { targetEmail: user.email, via: 'provisioning-script' },
        },
      });
      console.log(`Granted PLATFORM_OWNER to ${email} (status: ${user.status}).`);
    }
  }
} finally {
  await prisma.$disconnect();
}
