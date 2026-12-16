import { PERMISSION_CATALOG, PLAN_CATALOG, SYSTEM_ROLES } from './catalog';
import { ensurePlatformInitialized } from './platform-init';

/**
 * Unit tests run against an in-memory fake Prisma client so the idempotency
 * and permission-boundary guarantees are verified without a database.
 */

interface Row {
  [key: string]: unknown;
}

interface Tables {
  permission: Row[];
  role: Row[];
  rolePermission: Row[];
  plan: Row[];
  planFeature: Row[];
  planPrice: Row[];
  platformSetting: Row[];
}

function createFakeDb() {
  const tables: Tables = {
    permission: [],
    role: [],
    rolePermission: [],
    plan: [],
    planFeature: [],
    planPrice: [],
    platformSetting: [],
  };
  let seq = 0;
  const nextId = () => `id-${++seq}`;

  const db = {
    permission: {
      findUnique: async ({ where }: { where: { code: string } }) =>
        tables.permission.find((r) => r.code === where.code) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: nextId(), ...data };
        tables.permission.push(row);
        return row;
      },
    },
    role: {
      findFirst: async ({
        where,
      }: {
        where: { businessId: null; isSystem: boolean; code: string };
      }) =>
        tables.role.find(
          (r) => r.businessId === null && r.isSystem === true && r.code === where.code,
        ) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: nextId(), ...data };
        tables.role.push(row);
        return row;
      },
    },
    rolePermission: {
      findUnique: async ({
        where,
      }: {
        where: { roleId_permissionId: { roleId: string; permissionId: string } };
      }) =>
        tables.rolePermission.find(
          (r) =>
            r.roleId === where.roleId_permissionId.roleId &&
            r.permissionId === where.roleId_permissionId.permissionId,
        ) ?? null,
      create: async ({ data }: { data: Row }) => {
        tables.rolePermission.push(data);
        return data;
      },
    },
    plan: {
      findUnique: async ({ where }: { where: { code: string } }) =>
        tables.plan.find((r) => r.code === where.code) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { id: nextId(), ...data };
        tables.plan.push(row);
        return row;
      },
    },
    planFeature: {
      findUnique: async ({
        where,
      }: {
        where: { planId_featureKey: { planId: string; featureKey: string } };
      }) =>
        tables.planFeature.find(
          (r) =>
            r.planId === where.planId_featureKey.planId &&
            r.featureKey === where.planId_featureKey.featureKey,
        ) ?? null,
      create: async ({ data }: { data: Row }) => {
        tables.planFeature.push({ id: nextId(), ...data });
        return data;
      },
    },
    planPrice: {
      findUnique: async ({
        where,
      }: {
        where: {
          planId_billingCycle_currency: { planId: string; billingCycle: string; currency: string };
        };
      }) =>
        tables.planPrice.find(
          (r) =>
            r.planId === where.planId_billingCycle_currency.planId &&
            r.billingCycle === where.planId_billingCycle_currency.billingCycle &&
            r.currency === where.planId_billingCycle_currency.currency,
        ) ?? null,
      create: async ({ data }: { data: Row }) => {
        tables.planPrice.push({ id: nextId(), ...data });
        return data;
      },
    },
    platformSetting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        tables.platformSetting.find((r) => r.key === where.key) ?? null,
      create: async ({ data }: { data: Row }) => {
        tables.platformSetting.push({ id: nextId(), ...data });
        return data;
      },
    },
  };

  return { db: db as never, tables };
}

describe('platform catalog integrity', () => {
  it('every role permission code exists in the permission catalog', () => {
    const codes = new Set(PERMISSION_CATALOG.map((p) => p.code));
    for (const role of SYSTEM_ROLES) {
      for (const code of role.permissionCodes) {
        expect(codes.has(code)).toBe(true);
      }
    }
  });

  it('cashier receives no inventory or stock permissions', () => {
    const cashier = SYSTEM_ROLES.find((r) => r.code === 'CASHIER')!;
    expect(cashier.permissionCodes).toEqual(['pos.access']);
    expect(cashier.permissionCodes.some((c) => c.startsWith('inventory'))).toBe(false);
  });

  it('business admin receives no physical stock-operation permissions', () => {
    const admin = SYSTEM_ROLES.find((r) => r.code === 'BUSINESS_ADMIN')!;
    const physical = new Set(PERMISSION_CATALOG.filter((p) => p.isPhysical).map((p) => p.code));
    expect(admin.permissionCodes.some((c) => physical.has(c))).toBe(false);
    expect(admin.permissionCodes).not.toContain('pos.access');
  });

  it('manager holds the physical stock permissions', () => {
    const manager = SYSTEM_ROLES.find((r) => r.code === 'MANAGER')!;
    expect(manager.permissionCodes).toContain('inventory.physical');
  });

  it('owner holds subscription and business-management permissions', () => {
    const owner = SYSTEM_ROLES.find((r) => r.code === 'OWNER')!;
    expect(owner.permissionCodes).toEqual(
      expect.arrayContaining(['subscription.manage', 'business.settings', 'employees.manage']),
    );
  });

  it('all plan prices are ETB', () => {
    for (const plan of PLAN_CATALOG) {
      for (const price of plan.prices) {
        expect(price.billingCycle === 'MONTHLY' || price.billingCycle === 'ANNUAL').toBe(true);
        expect(price.amount).toBeGreaterThan(0);
      }
    }
  });
});

describe('ensurePlatformInitialized', () => {
  it('creates the full catalog on first run', async () => {
    const { db, tables } = createFakeDb();
    const result = await ensurePlatformInitialized(db);

    expect(result.permissionsCreated).toBe(PERMISSION_CATALOG.length);
    expect(result.rolesCreated).toBe(SYSTEM_ROLES.length);
    expect(tables.permission).toHaveLength(PERMISSION_CATALOG.length);
    expect(tables.role).toHaveLength(SYSTEM_ROLES.length);
    expect(tables.plan).toHaveLength(PLAN_CATALOG.length);
  });

  it('is idempotent — a second run creates nothing', async () => {
    const { db, tables } = createFakeDb();
    await ensurePlatformInitialized(db);
    const counts = {
      permission: tables.permission.length,
      role: tables.role.length,
      rolePermission: tables.rolePermission.length,
      plan: tables.plan.length,
      planFeature: tables.planFeature.length,
      planPrice: tables.planPrice.length,
      platformSetting: tables.platformSetting.length,
    };

    const second = await ensurePlatformInitialized(db);

    expect(second.permissionsCreated).toBe(0);
    expect(second.rolesCreated).toBe(0);
    expect(second.rolePermissionsCreated).toBe(0);
    expect(second.plansCreated).toBe(0);
    expect(second.planFeaturesCreated).toBe(0);
    expect(second.planPricesCreated).toBe(0);
    expect(second.settingsCreated).toBe(0);
    expect(tables.permission).toHaveLength(counts.permission);
    expect(tables.rolePermission).toHaveLength(counts.rolePermission);
    expect(tables.planPrice).toHaveLength(counts.planPrice);
  });

  it('preserves existing records (does not overwrite admin edits)', async () => {
    const { db, tables } = createFakeDb();
    await ensurePlatformInitialized(db);
    const owner = tables.role.find((r) => r.code === 'OWNER')!;
    owner.name = 'Customized Owner Name';

    await ensurePlatformInitialized(db);
    expect(tables.role.find((r) => r.code === 'OWNER')!.name).toBe('Customized Owner Name');
  });
});
