import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.warn('Starting database seed...');

  // Create default roles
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

  const businessAdminRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'BUSINESS_ADMIN' } },
    update: {},
    create: {
      businessId: null,
      code: 'BUSINESS_ADMIN',
      name: 'Business Administrator',
      description: 'Administrative access without physical stock operations',
      isSystem: true,
    },
  });

  const managerRole = await prisma.role.upsert({
    where: { businessId_code: { businessId: null, code: 'MANAGER' } },
    update: {},
    create: {
      businessId: null,
      code: 'MANAGER',
      name: 'Branch Manager',
      description: 'Branch management without purchase order approval',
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
      description: 'POS-only access',
      isSystem: true,
    },
  });

  console.warn('Created default roles:', {
    owner: ownerRole.code,
    businessAdmin: businessAdminRole.code,
    manager: managerRole.code,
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

  // OWNER: All permissions
  const ownerPermissions = createdPermissions.map((p) => ({
    roleId: ownerRole.id,
    permissionId: p.id,
  }));
  await prisma.rolePermission.createMany({
    data: ownerPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${ownerPermissions.length} permissions to OWNER role`);

  // BUSINESS_ADMIN: No physical operations, no purchase approval
  const businessAdminPermissions = createdPermissions
    .filter((p) => !p.isPhysical && p.code !== 'purchase.approve')
    .map((p) => ({
      roleId: businessAdminRole.id,
      permissionId: p.id,
    }));
  await prisma.rolePermission.createMany({
    data: businessAdminPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${businessAdminPermissions.length} permissions to BUSINESS_ADMIN role`);

  // MANAGER: No purchase approval, can resolve reconciliation
  const managerPermissions = createdPermissions
    .filter((p) => p.code !== 'purchase.approve')
    .map((p) => ({
      roleId: managerRole.id,
      permissionId: p.id,
    }));
  await prisma.rolePermission.createMany({
    data: managerPermissions,
    skipDuplicates: true,
  });
  console.warn(`Assigned ${managerPermissions.length} permissions to MANAGER role`);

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
