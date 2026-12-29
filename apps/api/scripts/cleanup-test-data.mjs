#!/usr/bin/env node
/**
 * Dev-DB hygiene: remove automated-test residue while preserving real data.
 *
 * Test artifacts are identified structurally, not by name guessing:
 *   - "keep" businesses are those OWNED by real accounts (the gmail users
 *     plus the owner of the manually-created 'sd' business).
 *   - "keep" users are the keep-business owners plus anyone holding a
 *     membership in a keep business (plus the platform owner).
 *   - everything else is treated as test residue: businesses, their
 *     business-scoped rows, memberships, users, sessions, credentials and
 *     audit events.
 *
 * Usage (from apps/api):
 *   node --env-file-if-exists=../../.env scripts/cleanup-test-data.mjs          # dry run
 *   node --env-file-if-exists=../../.env scripts/cleanup-test-data.mjs --apply  # delete
 *
 * Runs inside a transaction with FK triggers disabled (dev database only).
 */
import { PrismaClient } from '@prisma/client';

const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();

// Real accounts in this dev database. Extend if more real users appear.
const KEEP_OWNER_EMAILS = new Set([
  'bruktawitze@gmail.com',
  'bruktawit874@gmail.com',
  'p5p6-owner@test.local', // owns the manually-created "sd" business
]);

const BUSINESS_ID_TABLES = `
  SELECT table_name FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name = 'businessId'
`;

const USER_REF_COLS = `
  SELECT table_name, column_name FROM information_schema.columns
  WHERE table_schema = 'public'
    AND column_name IN (
      'userId', 'recipientUserId', 'actorUserId', 'openedByUserId',
      'assignedToUserId', 'supportUserId', 'grantedByUserId'
    )
`;

/** Build `IN ($1,$2,...)` placeholders + params for a uuid list. */
function inClause(ids) {
  return {
    sql: ids.map((_, i) => `$${i + 1}::uuid`).join(','),
    params: ids,
  };
}

async function countWhere(table, column, ids) {
  const { sql, params } = inClause(ids);
  const rows = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS c FROM "${table}" WHERE "${column}" IN (${sql})`,
    ...params,
  );
  return rows[0].c;
}

try {
  // --- Resolve keep sets -----------------------------------------------------
  const keepOwners = await prisma.user.findMany({
    where: { email: { in: [...KEEP_OWNER_EMAILS] } },
    select: { id: true, email: true },
  });
  const keepOwnerIds = keepOwners.map((u) => u.id);

  const ownedMemberships = await prisma.membership.findMany({
    where: { isOwner: true, userId: { in: keepOwnerIds } },
    select: { businessId: true },
  });
  const keepBusinessIds = [...new Set(ownedMemberships.map((m) => m.businessId))];

  const memberUserIds = await prisma.membership.findMany({
    where: { businessId: { in: keepBusinessIds } },
    select: { userId: true },
  });
  const keepUserIds = [...new Set([...keepOwnerIds, ...memberUserIds.map((m) => m.userId)])];

  const allBusinesses = await prisma.business.findMany({ select: { id: true, name: true } });
  const testBusinessIds = allBusinesses
    .filter((b) => !keepBusinessIds.includes(b.id))
    .map((b) => b.id);
  const allUsers = await prisma.user.findMany({ select: { id: true, email: true } });
  const testUserIds = allUsers.filter((u) => !keepUserIds.includes(u.id)).map((u) => u.id);

  const keepBizNames = allBusinesses
    .filter((b) => keepBusinessIds.includes(b.id))
    .map((b) => b.name);
  console.log('KEEP businesses:', keepBizNames.join(', ') || '(none)');
  console.log(`DELETE businesses: ${testBusinessIds.length}, users: ${testUserIds.length}`);
  if (!apply) console.log('\nDry run — pass --apply to delete.');

  // --- Discover affected tables ----------------------------------------------
  const bizTables = (await prisma.$queryRawUnsafe(BUSINESS_ID_TABLES)).map((r) => r.table_name);
  const userCols = await prisma.$queryRawUnsafe(USER_REF_COLS);

  // --- Dry-run counts ----------------------------------------------------------
  const report = [];
  for (const t of bizTables) {
    const c = await countWhere(t, 'businessId', testBusinessIds);
    if (c > 0) report.push([t, 'businessId', c]);
  }
  for (const { table_name: t, column_name: col } of userCols) {
    if (t === 'User') continue;
    const c = await countWhere(t, col, testUserIds);
    if (c > 0) report.push([t, col, c]);
  }
  report.sort((a, b) => b[2] - a[2]);
  for (const [t, col, c] of report) console.log(`  ${String(c).padStart(5)}  ${t}.${col}`);

  if (!apply) {
    console.log('\nDry run complete. Re-run with --apply to delete.');
  } else {
    // --- Apply -------------------------------------------------------------------
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);

      const bizIn = inClause(testBusinessIds);
      const userIn = inClause(testUserIds);

      for (const t of bizTables) {
        await tx.$executeRawUnsafe(
          `DELETE FROM "${t}" WHERE "businessId" IN (${bizIn.sql})`,
          ...bizIn.params,
        );
      }
      // Membership-scoped rows of test users inside KEEP businesses (branch
      // assignments, audit actor links) before their memberships are removed.
      const memSub = `SELECT id FROM "Membership" WHERE "userId" IN (${userIn.sql})`;
      await tx.$executeRawUnsafe(
        `DELETE FROM "MembershipBranchAssignment" WHERE "membershipId" IN (${memSub})`,
        ...userIn.params,
      );
      await tx.$executeRawUnsafe(
        `DELETE FROM "AuditEvent" WHERE "actorMembershipId" IN (${memSub})`,
        ...userIn.params,
      );

      for (const { table_name: t, column_name: col } of userCols) {
        if (t === 'User') continue;
        await tx.$executeRawUnsafe(
          `DELETE FROM "${t}" WHERE "${col}" IN (${userIn.sql})`,
          ...userIn.params,
        );
      }
      // Null dangling granter references on kept users before deleting actors.
      await tx.$executeRawUnsafe(
        `UPDATE "User" SET "platformRoleGrantedById" = NULL
       WHERE "platformRoleGrantedById" IN (${userIn.sql})`,
        ...userIn.params,
      );
      await tx.$executeRawUnsafe(
        `DELETE FROM "User" WHERE id IN (${userIn.sql})`,
        ...userIn.params,
      );
      await tx.$executeRawUnsafe(
        `DELETE FROM "Business" WHERE id IN (${bizIn.sql})`,
        ...bizIn.params,
      );
    });

    const [bu, bb] = await Promise.all([prisma.business.count(), prisma.user.count()]);
    console.log(`\nDone. Remaining: ${bu} businesses, ${bb} users.`);
  }
} finally {
  await prisma.$disconnect();
}
