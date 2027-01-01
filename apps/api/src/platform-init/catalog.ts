/**
 * Simplified platform catalog: permissions, system roles, role→permission
 * mappings, subscription plans and platform settings.
 *
 * SIMPLIFIED PERMISSION MODEL:
 * - 5 broad permissions instead of 19 granular ones
 * - Easier to understand, implement, and maintain
 * - Permission codes match client-side ROLE_PERMISSIONS (apps/web session.tsx)
 *
 * Role boundaries:
 *  - OWNER: full_access - Complete control over business
 *  - MANAGER: manage - Operations management (except billing/settings)
 *  - CASHIER: pos - POS access only
 *  - SELLER: none - No digital access (physical staff)
 *  - PLATFORM_OWNER: platform - Platform-wide administration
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
  perm('platform', 'PLATFORM', false, 'Platform-wide administrative access'),
  perm(
    'full_access',
    'BUSINESS',
    false,
    'Complete control over business operations, settings, and data',
  ),
  perm(
    'manage',
    'BUSINESS',
    false,
    'Operations management (inventory, catalog, purchasing, reports, employees)',
  ),
  perm('pos', 'BRANCH', false, 'Point-of-sale access for cashier operations'),
  perm('none', 'BUSINESS', false, 'No digital system access (physical staff only)'),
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
    permissionCodes: ['platform'],
  },
  {
    code: 'OWNER',
    name: 'Business Owner',
    description: 'Business ownership with complete control over business operations',
    permissionCodes: ['full_access'],
  },
  {
    code: 'MANAGER',
    name: 'Manager',
    description: 'Operational management within assigned branches',
    permissionCodes: ['manage'],
  },
  {
    code: 'SELLER',
    name: 'Seller',
    description: 'Physical sales staff without digital system access',
    permissionCodes: ['none'],
  },
  {
    code: 'CASHIER',
    name: 'Cashier',
    description: 'Digital POS user with cashier operations access',
    permissionCodes: ['pos'],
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
      { featureKey: 'reports' },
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
      { featureKey: 'ai_insights' },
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
    description: 'Default trial length for new subscriptions (14 days)',
  },
  {
    key: 'billing.provider',
    value: 'chapa',
    description: 'Payment provider: chapa for real payments (configure CHAPA_SECRET_KEY in .env)',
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
