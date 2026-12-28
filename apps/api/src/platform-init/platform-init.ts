import type { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { BusinessOnboardingService } from '../business/services/business-onboarding.service';
import { IndustrySeedService } from '../business/services/industry-seed.service';
import { PERMISSION_CATALOG, PLAN_CATALOG, PLATFORM_SETTINGS, SYSTEM_ROLES } from './catalog';

export interface PlatformInitResult {
  permissionsCreated: number;
  permissionsExisting: number;
  rolesCreated: number;
  rolesExisting: number;
  rolePermissionsCreated: number;
  plansCreated: number;
  plansExisting: number;
  planFeaturesCreated: number;
  planPricesCreated: number;
  settingsCreated: number;
  settingsExisting: number;
  demoBusinessesCreated?: number;
}

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Idempotent platform bootstrap. Safe to run on every deploy/startup:
 * every record is matched on its natural unique key and only created when
 * absent — existing rows (including admin-edited ones) are preserved.
 *
 * System roles use businessId = null + isSystem = true, matching the lookup
 * convention in employees.service (`OR: [{ businessId }, { businessId: null,
 * isSystem: true }]`). The (businessId, code) unique index does not constrain
 * NULL businessId in Postgres, so lookups — not upserts — guarantee idempotency.
 */
export async function ensurePlatformInitialized(db: Db): Promise<PlatformInitResult> {
  const result: PlatformInitResult = {
    permissionsCreated: 0,
    permissionsExisting: 0,
    rolesCreated: 0,
    rolesExisting: 0,
    rolePermissionsCreated: 0,
    plansCreated: 0,
    plansExisting: 0,
    planFeaturesCreated: 0,
    planPricesCreated: 0,
    settingsCreated: 0,
    settingsExisting: 0,
  };

  // 1. Permissions ---------------------------------------------------------
  const permissionIds = new Map<string, string>();
  for (const p of PERMISSION_CATALOG) {
    const existing = await db.permission.findUnique({ where: { code: p.code } });
    if (existing) {
      permissionIds.set(p.code, existing.id);
      result.permissionsExisting += 1;
      continue;
    }
    const created = await db.permission.create({
      data: {
        code: p.code,
        resource: p.resource,
        subject: p.subject,
        action: p.action,
        scope: p.scope,
        isPhysical: p.isPhysical,
        description: p.description,
      },
      select: { id: true },
    });
    permissionIds.set(p.code, created.id);
    result.permissionsCreated += 1;
  }

  // 2. System roles + role-permission mappings -----------------------------
  const roleIds = new Map<string, string>();
  for (const role of SYSTEM_ROLES) {
    let roleRow = await db.role.findFirst({
      where: { businessId: null, isSystem: true, code: role.code },
      select: { id: true },
    });
    if (roleRow) {
      result.rolesExisting += 1;
    } else {
      roleRow = await db.role.create({
        data: {
          businessId: null,
          code: role.code,
          name: role.name,
          description: role.description,
          isSystem: true,
        },
        select: { id: true },
      });
      result.rolesCreated += 1;
    }
    roleIds.set(role.code, roleRow.id);

    for (const permCode of role.permissionCodes) {
      const permissionId = permissionIds.get(permCode);
      if (!permissionId) continue; // catalog bug — surfaced by tests
      const existing = await db.rolePermission.findUnique({
        where: { roleId_permissionId: { roleId: roleRow.id, permissionId } },
        select: { roleId: true },
      });
      if (existing) continue;
      await db.rolePermission.create({ data: { roleId: roleRow.id, permissionId } });
      result.rolePermissionsCreated += 1;
    }
  }

  // 3. Plans, features and prices ------------------------------------------
  for (const plan of PLAN_CATALOG) {
    let planRow = await db.plan.findUnique({ where: { code: plan.code }, select: { id: true } });
    if (planRow) {
      result.plansExisting += 1;
    } else {
      planRow = await db.plan.create({
        data: {
          code: plan.code,
          name: plan.name,
          description: plan.description,
          status: 'ACTIVE',
          isPublic: true,
        },
        select: { id: true },
      });
      result.plansCreated += 1;
    }

    for (const feature of plan.features) {
      const existing = await db.planFeature.findUnique({
        where: {
          planId_featureKey: { planId: planRow.id, featureKey: feature.featureKey },
        },
        select: { id: true },
      });
      if (existing) continue;
      await db.planFeature.create({
        data: {
          planId: planRow.id,
          featureKey: feature.featureKey,
          limitValue: feature.limitValue ?? null,
          isUnlimited: feature.limitValue === undefined,
          unit: feature.unit ?? null,
        },
      });
      result.planFeaturesCreated += 1;
    }

    for (const price of plan.prices) {
      const existing = await db.planPrice.findUnique({
        where: {
          planId_billingCycle_currency: {
            planId: planRow.id,
            billingCycle: price.billingCycle,
            currency: 'ETB',
          },
        },
        select: { id: true },
      });
      if (existing) continue;
      await db.planPrice.create({
        data: {
          planId: planRow.id,
          billingCycle: price.billingCycle,
          currency: 'ETB',
          amount: price.amount,
          isActive: true,
        },
      });
      result.planPricesCreated += 1;
    }
  }

  // 4. Platform settings ----------------------------------------------------
  for (const setting of PLATFORM_SETTINGS) {
    const existing = await db.platformSetting.findUnique({
      where: { key: setting.key },
      select: { id: true },
    });
    if (existing) {
      result.settingsExisting += 1;
      continue;
    }
    await db.platformSetting.create({
      data: {
        key: setting.key,
        value: setting.value as Prisma.InputJsonValue,
        description: setting.description,
      },
    });
    result.settingsCreated += 1;
  }

  return result;
}

/**
 * Seed demo environment with pre-configured demo businesses.
 * This is separate from platform initialization and should only run in demo environments.
 */
export async function seedDemoEnvironment(db: PrismaClient): Promise<number> {
  const { DemoSeedService } = await import('./demo-seed.service');
  const prisma = db as PrismaService;
  const industrySeed = new IndustrySeedService(prisma);
  const onboarding = new BusinessOnboardingService(prisma, industrySeed);
  const demoSeed = new DemoSeedService(prisma, onboarding);

  await demoSeed.seedDemoEnvironment(db);

  // Count demo businesses created
  const demoBusinesses = await db.business.count({
    where: { name: { contains: 'Demo' } },
  });

  return demoBusinesses;
}
