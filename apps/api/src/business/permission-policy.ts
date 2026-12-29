const MANAGE_PERMISSIONS = new Set([
  'branch.operations',
  'catalog.manage',
  'catalog.view',
  'employees.manage',
  'inventory.manage',
  'inventory.physical',
  'inventory.records',
  'pos.access',
  'purchasing.manage',
  'purchasing.prepare',
  'purchasing.records',
  'reports.branch',
  'sales.view',
  'suppliers.manage',
]);

export function hasPermission(grants: readonly string[], required: string): boolean {
  if (grants.includes(required)) return true;
  if (required === 'platform') return false;
  if (grants.includes('full_access')) return true;
  if (grants.includes('manage') && MANAGE_PERMISSIONS.has(required)) return true;
  return grants.includes('pos') && required === 'pos.access';
}
