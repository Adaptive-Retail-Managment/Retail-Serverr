/**
 * Canonical platform catalog: permissions, system roles, role→permission
 * mappings, subscription plans and platform settings.
 *
 * Permission codes intentionally match the client-side ROLE_PERMISSIONS keys
 * (apps/web session.tsx) so `GET /businesses/:id/context` permissions can
 * shape navigation directly. Enforcement is always server-side.
 *
 * Role boundaries (MASTER_PROJECT_REQUIREMENTS §3):
 *  - OWNER: full business authority incl. subscription/billing, POS access.
 *  - MANAGER: assigned-branch physical stock operations and POS access.
 *  - CASHIER: POS access only — NO inventory permissions at all.
 *  - SELLER: physical-only staff — NO digital access.
 */

export interface PermissionSeed {
  code: string;
  resource: string;
  subject: string;
  action: string;
  scope: 'PLATFORM' | 'BUSINESS' | 'BRANCH';
  isPhysical: boolean;
  description: string;
}

function perm(
  code: string,
  scope: PermissionSeed['scope'],
  isPhysical: boolean,
  description: string,
): PermissionSeed {
  const [resource, subject, action] = code.split('.');
  return {
    code,
    resource: resource ?? code,
    subject: subject ?? 'all',
    action: action ?? 'manage',
    scope,
    isPhysical,
    description,
  };
}

export const PERMISSION_CATALOG: readonly PermissionSeed[] = [
  perm('subscription.manage', 'BUSINESS', false, 'View and manage the business subscription'),
  perm('business.settings', 'BUSINESS', false, 'Business-wide settings'),
  perm('business.settings.digital', 'BUSINESS', false, 'Digital (non-physical) business settings'),
  perm('branch.manage', 'BUSINESS', false, 'Create and manage branches'),
  perm('branch.operations', 'BRANCH', true, 'Day-to-day branch operations'),
  perm('catalog.manage', 'BUSINESS', false, 'Create and edit catalog items'),
  perm('catalog.view', 'BRANCH', false, 'View catalog items'),
  perm('inventory.manage', 'BUSINESS', false, 'Inventory configuration and oversight'),
  perm('inventory.records', 'BUSINESS', false, 'Digital inventory records (no physical counts)'),
  perm(
    'inventory.physical',
    'BRANCH',
    true,
    'Physical stock operations: stocktakes, transfers, quarantine',
  ),
  perm('purchasing.manage', 'BUSINESS', false, 'Purchasing orders and approvals'),
  perm('purchasing.records', 'BUSINESS', false, 'Digital purchasing records'),
  perm('purchasing.prepare', 'BRANCH', false, 'Prepare purchase requests'),
  perm('suppliers.manage', 'BUSINESS', false, 'Supplier management'),
  perm('employees.manage', 'BUSINESS', false, 'Employee directory, roles and invitations'),
  perm('expenses.manage', 'BUSINESS', false, 'Operating expenses and financial tracking'),
  perm('reports.view', 'BUSINESS', false, 'Business-wide reports'),
  perm('reports.branch', 'BRANCH', false, 'Branch-scoped reports'),
  perm('ai.insights', 'BUSINESS', false, 'AI insights and forecasting'),
  perm('sales.view', 'BUSINESS', false, 'View sales history and reports'),
  perm('pos.access', 'BRANCH', false, 'Point-of-sale access'),
];

export interface RoleSeed {
  code: string;
  name: string;
  description: string;
  permissionCodes: readonly string[];
}

export const SYSTEM_ROLES: readonly RoleSeed[] = [
  {
    code: 'PLATFORM_OWNER',
    name: 'Platform Owner / Super Administrator',
    description: 'Platform-wide administrative authority (not a business-level role)',
    permissionCodes: [
      // Platform owners operate at platform level, not business level
      // Platform-specific permissions would be defined here when platform admin features are implemented
    ],
  },
  {
    code: 'OWNER',
    name: 'Business Owner',
    description: 'Business ownership, subscriptions and global settings',
    permissionCodes: [
      'subscription.manage',
      'business.settings',
      'branch.manage',
      'catalog.manage',
      'inventory.manage',
      'purchasing.manage',
      'suppliers.manage',
      'employees.manage',
      'expenses.manage',
      'reports.view',
      'ai.insights',
      'sales.view',
      'pos.access', // Owner can access POS in their business
    ],
  },
  {
    code: 'MANAGER',
    name: 'Manager',
    description: 'Operational management within assigned branches',
    permissionCodes: [
      'branch.operations',
      'inventory.physical',
      'catalog.view',
      'purchasing.prepare',
      'reports.branch',
      'sales.view',
      'pos.access', // Managers can access POS in their assigned branches
    ],
  },
  {
    code: 'SELLER',
    name: 'Seller',
    description: 'Physical sales staff without digital system access',
    permissionCodes: [
      // Sellers are physical-only staff with no digital permissions
    ],
  },
  {
    code: 'CASHIER',
    name: 'Cashier',
    description: 'Digital POS user with cashier operations access',
    permissionCodes: ['pos.access'],
  },
];

export interface PlanSeed {
  code: string;
  name: string;
  description: string;
  /** PlanFeature rows: featureKey → limit (null = flag only). */
  features: { featureKey: string; limitValue?: number; unit?: string }[];
  /** PlanPrice rows per billing cycle, ETB. */
  prices: { billingCycle: 'MONTHLY' | 'ANNUAL'; amount: number }[];
}

/**
 * Mirrors the client catalog (apps/web subscription-plans.ts) so demo and
 * API modes describe the same commercial offers. Prices remain configurable
 * here pending the commercial team's final decision — ETB only.
 */
export const PLAN_CATALOG: readonly PlanSeed[] = [
  {
    code: 'starter',
    name: 'Starter',
    description: 'Single-branch retail operations',
    features: [
      { featureKey: 'pos' },
      { featureKey: 'catalog' },
      { featureKey: 'inventory' },
      { featureKey: 'reports_basic' },
      { featureKey: 'branches', limitValue: 1, unit: 'branches' },
    ],
    prices: [
      { billingCycle: 'MONTHLY', amount: 499 },
      { billingCycle: 'ANNUAL', amount: 4990 },
    ],
  },
  {
    code: 'growth',
    name: 'Growth',
    description: 'Multi-branch growth with purchasing and employees',
    features: [
      { featureKey: 'pos' },
      { featureKey: 'catalog' },
      { featureKey: 'inventory' },
      { featureKey: 'purchasing' },
      { featureKey: 'reports' },
      { featureKey: 'multi_branch' },
      { featureKey: 'employees' },
      { featureKey: 'expenses' },
      { featureKey: 'branches', limitValue: 3, unit: 'branches' },
    ],
    prices: [
      { billingCycle: 'MONTHLY', amount: 1499 },
      { billingCycle: 'ANNUAL', amount: 14990 },
    ],
  },
  {
    code: 'business',
    name: 'Business',
    description: 'Full platform including AI insights and priority support',
    features: [
      { featureKey: 'pos' },
      { featureKey: 'catalog' },
      { featureKey: 'inventory' },
      { featureKey: 'purchasing' },
      { featureKey: 'reports' },
      { featureKey: 'multi_branch' },
      { featureKey: 'employees' },
      { featureKey: 'expenses' },
      { featureKey: 'ai_insights' },
      { featureKey: 'priority_support' },
      { featureKey: 'branches', limitValue: 10, unit: 'branches' },
    ],
    prices: [
      { billingCycle: 'MONTHLY', amount: 2999 },
      { billingCycle: 'ANNUAL', amount: 29990 },
    ],
  },
];

export const PLATFORM_SETTINGS: readonly { key: string; value: unknown; description: string }[] = [
  {
    key: 'platform.business_creation_enabled',
    value: true,
    description: 'Allow authenticated users to create businesses',
  },
  {
    key: 'platform.max_businesses_per_owner',
    value: null,
    description: 'Owner business cap; null = unlimited pending commercial decision',
  },
  {
    key: 'platform.default_trial_days',
    value: 14,
    description: 'Default trial length for new subscriptions',
  },
  {
    key: 'billing.provider',
    value: 'manual',
    description: 'Payment provider: manual until Chapa credentials are configured',
  },
  {
    key: 'billing.multi_business_discounts',
    value: {
      tiers: [
        { minBusinesses: 2, discountPercent: 10 },
        { minBusinesses: 3, discountPercent: 15 },
        { minBusinesses: 4, discountPercent: 20 },
      ],
    },
    description:
      'Multi-business owner discount tiers: discountPercent applies when the owner has at least minBusinesses qualifying businesses',
  },
];
