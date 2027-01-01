import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.warn('Starting database seed...');

  // Create platform-level role
  const platformOwnerRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'PLATFORM_OWNER' } },
    update: {},
    create: {
      businessId: null,
      code: 'PLATFORM_OWNER',
      name: 'Platform Owner / Super Administrator',
      description: 'Platform-wide administrative authority for MODERNMANAGE SaaS platform',
      isSystem: true,
    },
  });

  // Create business-level roles
  const ownerRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'OWNER' } },
    update: {},
    create: {
      businessId: null,
      code: 'OWNER',
      name: 'Business Owner',
      description: 'Full authority within the business',
      isSystem: true,
    },
  });

  const managerRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'MANAGER' } },
    update: {},
    create: {
      businessId: null,
      code: 'MANAGER',
      name: 'Manager',
      description: 'Operational management within assigned branches',
      isSystem: true,
    },
  });

  const sellerRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'SELLER' } },
    update: {},
    create: {
      businessId: null,
      code: 'SELLER',
      name: 'Seller',
      description: 'Physical sales staff without digital system access',
      isSystem: true,
    },
  });

  const cashierRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'CASHIER' } },
    update: {},
    create: {
      businessId: null,
      code: 'CASHIER',
      name: 'Cashier',
      description: 'Digital POS user with cashier operations access',
      isSystem: true,
    },
  });

  console.warn('Created platform and business roles:', {
    platformOwner: platformOwnerRole.code,
    owner: ownerRole.code,
    manager: managerRole.code,
    seller: sellerRole.code,
    cashier: cashierRole.code,
  });

  // Define permissions
  const permissions = [
    // Business-wide permissions
    {
      code: 'business.view',
      resource: 'business',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View business information',
    },
    {
      code: 'business.edit',
      resource: 'business',
      subject: '*',
      action: 'edit',
      scope: 'BUSINESS',
      description: 'Edit business settings',
    },
    {
      code: 'business.delete',
      resource: 'business',
      subject: '*',
      action: 'delete',
      scope: 'BUSINESS',
      description: 'Delete business',
    },

    // Membership management
    {
      code: 'membership.view',
      resource: 'membership',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View memberships',
    },
    {
      code: 'membership.create',
      resource: 'membership',
      subject: '*',
      action: 'create',
      scope: 'BUSINESS',
      description: 'Invite members',
    },
    {
      code: 'membership.edit',
      resource: 'membership',
      subject: '*',
      action: 'edit',
      scope: 'BUSINESS',
      description: 'Edit member roles',
    },
    {
      code: 'membership.delete',
      resource: 'membership',
      subject: '*',
      action: 'delete',
      scope: 'BUSINESS',
      description: 'Remove members',
    },

    // Branch management
    {
      code: 'branch.view',
      resource: 'branch',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View branches',
    },
    {
      code: 'branch.create',
      resource: 'branch',
      subject: '*',
      action: 'create',
      scope: 'BUSINESS',
      description: 'Create branches',
    },
    {
      code: 'branch.edit',
      resource: 'branch',
      subject: '*',
      action: 'edit',
      scope: 'BUSINESS',
      description: 'Edit branch settings',
    },
    {
      code: 'branch.delete',
      resource: 'branch',
      subject: '*',
      action: 'delete',
      scope: 'BUSINESS',
      description: 'Delete branches',
    },

    // Product catalog (business-wide)
    {
      code: 'product.view',
      resource: 'product',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View products',
    },
    {
      code: 'product.create',
      resource: 'product',
      subject: '*',
      action: 'create',
      scope: 'BUSINESS',
      description: 'Create products',
    },
    {
      code: 'product.edit',
      resource: 'product',
      subject: '*',
      action: 'edit',
      scope: 'BUSINESS',
      description: 'Edit products',
    },
    {
      code: 'product.delete',
      resource: 'product',
      subject: '*',
      action: 'delete',
      scope: 'BUSINESS',
      description: 'Delete products',
    },
    {
      code: 'product.archive',
      resource: 'product',
      subject: '*',
      action: 'archive',
      scope: 'BUSINESS',
      description: 'Archive products',
    },

    // Inventory management (physical operations)
    {
      code: 'inventory.view',
      resource: 'inventory',
      subject: '*',
      action: 'view',
      scope: 'BRANCH',
      description: 'View inventory',
      isPhysical: true,
    },
    {
      code: 'inventory.adjust',
      resource: 'inventory',
      subject: '*',
      action: 'adjust',
      scope: 'BRANCH',
      description: 'Adjust inventory',
      isPhysical: true,
    },
    {
      code: 'inventory.transfer',
      resource: 'inventory',
      subject: '*',
      action: 'transfer',
      scope: 'BRANCH',
      description: 'Transfer inventory',
      isPhysical: true,
    },
    {
      code: 'inventory.stocktake',
      resource: 'inventory',
      subject: '*',
      action: 'stocktake',
      scope: 'BRANCH',
      description: 'Perform stocktake',
      isPhysical: true,
    },

    // Purchase orders
    {
      code: 'purchase.view',
      resource: 'purchase',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View purchase orders',
    },
    {
      code: 'purchase.create',
      resource: 'purchase',
      subject: '*',
      action: 'create',
      scope: 'BUSINESS',
      description: 'Create purchase requests',
    },
    {
      code: 'purchase.approve',
      resource: 'purchase',
      subject: '*',
      action: 'approve',
      scope: 'BUSINESS',
      description: 'Approve purchase orders',
    },
    {
      code: 'purchase.receive',
      resource: 'purchase',
      subject: '*',
      action: 'receive',
      scope: 'BRANCH',
      description: 'Receive goods',
      isPhysical: true,
    },

    // Sales (POS)
    {
      code: 'sales.view',
      resource: 'sales',
      subject: '*',
      action: 'view',
      scope: 'BRANCH',
      description: 'View sales',
    },
    {
      code: 'sales.create',
      resource: 'sales',
      subject: '*',
      action: 'create',
      scope: 'BRANCH',
      description: 'Create sales',
      isPhysical: true,
    },
    {
      code: 'sales.void',
      resource: 'sales',
      subject: '*',
      action: 'void',
      scope: 'BRANCH',
      description: 'Void sales',
      isPhysical: true,
    },
    {
      code: 'sales.refund',
      resource: 'sales',
      subject: '*',
      action: 'refund',
      scope: 'BRANCH',
      description: 'Process refunds',
      isPhysical: true,
    },

    // Reconciliation
    {
      code: 'reconciliation.view',
      resource: 'reconciliation',
      subject: '*',
      action: 'view',
      scope: 'BRANCH',
      description: 'View reconciliations',
    },
    {
      code: 'reconciliation.resolve',
      resource: 'reconciliation',
      subject: '*',
      action: 'resolve',
      scope: 'BRANCH',
      description: 'Resolve reconciliation exceptions',
    },

    // Reporting
    {
      code: 'report.view',
      resource: 'report',
      subject: '*',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View business reports',
    },
    {
      code: 'report.branch',
      resource: 'report',
      subject: '*',
      action: 'view',
      scope: 'BRANCH',
      description: 'View branch reports',
    },

    // AI Insights
    {
      code: 'ai.insights',
      resource: 'ai',
      subject: 'insights',
      action: 'view',
      scope: 'BUSINESS',
      description: 'View AI insights, demand forecasts and sales summaries',
    },
  ];

  // Create permissions
  const createdPermissions = [];
  for (const perm of permissions) {
    const permission = await prisma.permission.upsert({
      where: { code: perm.code },
      update: {},
      create: perm,
    });
    createdPermissions.push(permission);
  }

  console.warn(`Created ${createdPermissions.length} permissions`);

  // Assign permissions to roles

  // PLATFORM_OWNER: Platform-wide permissions (to be defined when platform admin features are implemented)
  // For now, platform owner gets no business-level permissions as they operate at platform level
  console.warn('Platform Owner role created (no business permissions assigned)');

  // OWNER: All business permissions
  const ownerPermissions = createdPermissions.map((p) => ({
    roleId: ownerRole.id,
    permissionId: p.id,
  }));
  await prisma.rolePermission.createMany({
    data: ownerPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${ownerPermissions.length} permissions to OWNER role`);

  // MANAGER: Operational management, can perform physical operations
  const managerPermissions = createdPermissions
    .filter((p) => p.code !== 'purchase.approve') // Cannot approve purchase orders
    .map((p) => ({
      roleId: managerRole.id,
      permissionId: p.id,
    }));
  await prisma.rolePermission.createMany({
    data: managerPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${managerPermissions.length} permissions to MANAGER role`);

  // SELLER: No digital permissions (physical-only role, no system access)
  console.warn('SELLER role created (no digital permissions - physical staff only)');

  // CASHIER: POS-only access
  const cashierPermissions = createdPermissions
    .filter((p) => p.resource === 'sales' || p.resource === 'reconciliation')
    .filter(
      (p) =>
        p.code === 'sales.create' || p.code === 'sales.void' || p.code === 'reconciliation.view',
    )
    .map((p) => ({
      roleId: cashierRole.id,
      permissionId: p.id,
    }));
  await prisma.rolePermission.createMany({
    data: cashierPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${cashierPermissions.length} permissions to CASHIER role`);

  console.warn('Seed completed successfully!');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
