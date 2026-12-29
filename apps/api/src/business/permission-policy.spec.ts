import { hasPermission } from './permission-policy';

describe('hasPermission', () => {
  it('grants full business access without granting platform access', () => {
    expect(hasPermission(['full_access'], 'subscription.manage')).toBe(true);
    expect(hasPermission(['full_access'], 'catalog.manage')).toBe(true);
    expect(hasPermission(['full_access'], 'platform')).toBe(false);
  });

  it('grants managers operational access but not billing or settings', () => {
    expect(hasPermission(['manage'], 'catalog.manage')).toBe(true);
    expect(hasPermission(['manage'], 'reports.branch')).toBe(true);
    expect(hasPermission(['manage'], 'reports.view')).toBe(false);
    expect(hasPermission(['manage'], 'pos.access')).toBe(true);
    expect(hasPermission(['manage'], 'expenses.manage')).toBe(false);
    expect(hasPermission(['manage'], 'subscription.manage')).toBe(false);
  });

  it('limits POS grants to point-of-sale access', () => {
    expect(hasPermission(['pos'], 'pos.access')).toBe(true);
    expect(hasPermission(['pos'], 'inventory.manage')).toBe(false);
  });
});
