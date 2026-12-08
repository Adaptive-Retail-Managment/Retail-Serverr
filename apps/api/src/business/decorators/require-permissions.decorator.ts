import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSIONS_KEY = 'requiredPermissions';

/**
 * Decorator to specify which permissions are required to access a route.
 *
 * Usage:
 *   @RequirePermissions('inventory.view', 'inventory.edit')
 *   @Post('inventory')
 *   async createInventory() { ... }
 *
 *   @RequirePermissions('pos.access')
 *   @Post('sales')
 *   async createSale() { ... }
 */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
