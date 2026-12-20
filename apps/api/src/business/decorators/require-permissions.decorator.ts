import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSIONS_KEY = 'requiredPermissions';
export const REQUIRED_ANY_PERMISSIONS_KEY = 'requiredAnyPermissions';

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

/**
 * Decorator to specify that the user needs ANY ONE of the listed permissions.
 *
 * Usage:
 *   @RequireAnyPermissions('catalog.view', 'catalog.manage')
 *   @Get('products')
 *   async listProducts() { ... }
 */
export const RequireAnyPermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_ANY_PERMISSIONS_KEY, permissions);
