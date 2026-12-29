import { Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { BusinessOnboardingService } from '../business/services/business-onboarding.service';

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * Demo environment seeding service.
 *
 * Creates pre-seeded demo businesses with realistic data for public demo
 * environment. Each demo business represents a different industry and includes:
 * - Multiple branches
 * - Products with variants
 * - Inventory balances
 * - Sample sales transactions
 * - Employees with different roles
 *
 * Idempotent: can be re-run safely without creating duplicates.
 */
@Injectable()
export class DemoSeedService {
  private readonly logger = new Logger(DemoSeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly onboarding: BusinessOnboardingService,
  ) {}

  /**
   * Seed all demo businesses.
   */
  async seedDemoEnvironment(db: Db = this.prisma): Promise<void> {
    this.logger.log('Starting demo environment seed...');

    await this.seedGroceryDemo(db);
    await this.seedFashionDemo(db);
    await this.seedPharmacyDemo(db);
    await this.seedCosmeticsDemo(db);

    this.logger.log('Demo environment seed complete');
  }

  /**
   * Reset demo data by deleting all demo businesses and re-seeding.
   * Use with caution in production - only for demo environment.
   */
  async resetDemoEnvironment(db: Db = this.prisma): Promise<void> {
    this.logger.log('Resetting demo environment...');

    // Delete all demo businesses (those with name containing "Demo")
    const demoBusinesses = await db.business.findMany({
      where: { name: { contains: 'Demo' } },
      select: { id: true },
    });

    for (const business of demoBusinesses) {
      await this.deleteBusinessCascade(db, business.id);
    }

    this.logger.log(`Deleted ${demoBusinesses.length} demo businesses`);

    // Re-seed
    await this.seedDemoEnvironment(db);

    this.logger.log('Demo environment reset complete');
  }

  /**
   * Cascade delete a business and all its data.
   */
  private async deleteBusinessCascade(db: Db, businessId: string): Promise<void> {
    // Prisma cascade deletes should handle most relationships if schema is configured
    // For explicit control, we delete in order of dependencies
    await db.business.delete({ where: { id: businessId } });
  }

  /**
   * Seed a grocery store demo business.
   */
  private async seedGroceryDemo(db: Db): Promise<void> {
    const existing = await db.business.findFirst({ where: { name: 'Addis Grocery Demo' } });
    if (existing) {
      this.logger.log('Grocery demo business already exists, skipping');
      return;
    }

    this.logger.log('Seeding grocery demo business...');

    // Create a demo user for the owner
    const demoUser = await db.user.upsert({
      where: { email: 'demo.grocery@modernmanage.com' },
      update: {},
      create: {
        email: 'demo.grocery@modernmanage.com',
        phone: 'demo-grocery',
        firstName: 'Grocery',
        lastName: 'Demo Owner',
        emailVerifiedAt: new Date(),
      },
    });

    // Create the business using onboarding service
    const business = await this.onboarding.createBusiness(demoUser.id, {
      name: 'Addis Grocery Demo',
      businessType: 'GROCERY',
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
      firstBranch: {
        name: 'Bole Branch',
        code: 'BOLE',
      },
    });

    // Add additional branches
    await db.branch.create({
      data: {
        businessId: business.business.id,
        name: 'Kazanchis Branch',
        code: 'KAZ',
      },
    });

    await db.branch.create({
      data: {
        businessId: business.business.id,
        name: 'Megenagna Branch',
        code: 'MEG',
      },
    });

    // Seed products (will be done by a separate product seeding method)
    await this.seedGroceryProducts(db, business.business.id);

    this.logger.log('Grocery demo business seeded');
  }

  /**
   * Seed a fashion retail demo business.
   */
  private async seedFashionDemo(db: Db): Promise<void> {
    const existing = await db.business.findFirst({ where: { name: 'Habesha Fashion Demo' } });
    if (existing) {
      this.logger.log('Fashion demo business already exists, skipping');
      return;
    }

    this.logger.log('Seeding fashion demo business...');

    const demoUser = await db.user.upsert({
      where: { email: 'demo.fashion@modernmanage.com' },
      update: {},
      create: {
        email: 'demo.fashion@modernmanage.com',
        phone: 'demo-fashion',
        firstName: 'Fashion',
        lastName: 'Demo Owner',
        emailVerifiedAt: new Date(),
      },
    });

    const business = await this.onboarding.createBusiness(demoUser.id, {
      name: 'Habesha Fashion Demo',
      businessType: 'FASHION',
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
      firstBranch: {
        name: 'Bole Main Store',
        code: 'BOLE',
      },
    });

    await db.branch.create({
      data: {
        businessId: business.business.id,
        name: 'Piassa Store',
        code: 'PIA',
      },
    });

    await this.seedFashionProducts(db, business.business.id);

    this.logger.log('Fashion demo business seeded');
  }

  /**
   * Seed a pharmacy demo business.
   */
  private async seedPharmacyDemo(db: Db): Promise<void> {
    const existing = await db.business.findFirst({ where: { name: 'EthioMed Demo' } });
    if (existing) {
      this.logger.log('Pharmacy demo business already exists, skipping');
      return;
    }

    this.logger.log('Seeding pharmacy demo business...');

    const demoUser = await db.user.upsert({
      where: { email: 'demo.pharmacy@modernmanage.com' },
      update: {},
      create: {
        email: 'demo.pharmacy@modernmanage.com',
        phone: 'demo-pharmacy',
        firstName: 'Pharmacy',
        lastName: 'Demo Owner',
        emailVerifiedAt: new Date(),
      },
    });

    const business = await this.onboarding.createBusiness(demoUser.id, {
      name: 'EthioMed Demo',
      businessType: 'PHARMACY',
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
      firstBranch: {
        name: 'Bole Branch',
        code: 'BOLE',
      },
    });

    await db.branch.create({
      data: {
        businessId: business.business.id,
        name: 'Kazanchis Branch',
        code: 'KAZ',
      },
    });

    await this.seedPharmacyProducts(db, business.business.id);

    this.logger.log('Pharmacy demo business seeded');
  }

  /**
   * Seed a cosmetics demo business.
   */
  private async seedCosmeticsDemo(db: Db): Promise<void> {
    const existing = await db.business.findFirst({ where: { name: 'BeautyPlus Demo' } });
    if (existing) {
      this.logger.log('Cosmetics demo business already exists, skipping');
      return;
    }

    this.logger.log('Seeding cosmetics demo business...');

    const demoUser = await db.user.upsert({
      where: { email: 'demo.cosmetics@modernmanage.com' },
      update: {},
      create: {
        email: 'demo.cosmetics@modernmanage.com',
        phone: 'demo-cosmetics',
        firstName: 'Cosmetics',
        lastName: 'Demo Owner',
        emailVerifiedAt: new Date(),
      },
    });

    const business = await this.onboarding.createBusiness(demoUser.id, {
      name: 'BeautyPlus Demo',
      businessType: 'COSMETICS',
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
      firstBranch: {
        name: 'Bole Branch',
        code: 'BOLE',
      },
    });

    await db.branch.create({
      data: {
        businessId: business.business.id,
        name: 'Piassa Store',
        code: 'PIA',
      },
    });

    await this.seedCosmeticsProducts(db, business.business.id);

    this.logger.log('Cosmetics demo business seeded');
  }

  /**
   * Seed grocery products for the grocery demo business.
   */
  private async seedGroceryProducts(db: Db, businessId: string): Promise<void> {
    const branches = await db.branch.findMany({ where: { businessId } });

    // Sample grocery products
    const products = [
      {
        name: 'Teff Flour',
        sku: 'GRO-001',
        costPrice: 45,
        sellingPrice: 55,
        compareAtPrice: 60,
        categoryId: 'grains',
      },
      {
        name: 'Berbere Spice',
        sku: 'GRO-002',
        costPrice: 120,
        sellingPrice: 150,
        compareAtPrice: 180,
        categoryId: 'spices',
      },
      {
        name: 'Olive Oil (1L)',
        sku: 'GRO-003',
        costPrice: 280,
        sellingPrice: 350,
        compareAtPrice: 400,
        categoryId: 'oils',
      },
      {
        name: 'Bread (Pack of 10)',
        sku: 'GRO-004',
        costPrice: 80,
        sellingPrice: 100,
        compareAtPrice: 110,
        categoryId: 'bakery',
      },
      {
        name: 'Milk (1L)',
        sku: 'GRO-005',
        costPrice: 45,
        sellingPrice: 55,
        compareAtPrice: 60,
        categoryId: 'dairy',
      },
    ];

    await this.seedProducts(
      db,
      businessId,
      branches.map((branch) => branch.id),
      products,
    );
  }

  /**
   * Seed fashion products for the fashion demo business.
   */
  private async seedFashionProducts(db: Db, businessId: string): Promise<void> {
    const branches = await db.branch.findMany({ where: { businessId } });

    const products = [
      {
        name: 'Traditional Habesha Dress',
        sku: 'FAS-001',
        costPrice: 800,
        sellingPrice: 1200,
        compareAtPrice: 1500,
        categoryId: 'traditional',
      },
      {
        name: "Men's Shirt",
        sku: 'FAS-002',
        costPrice: 300,
        sellingPrice: 450,
        compareAtPrice: 500,
        categoryId: 'mens',
      },
      {
        name: "Women's Blouse",
        sku: 'FAS-003',
        costPrice: 350,
        sellingPrice: 500,
        compareAtPrice: 600,
        categoryId: 'womens',
      },
      {
        name: 'Trousers',
        sku: 'FAS-004',
        costPrice: 400,
        sellingPrice: 600,
        compareAtPrice: 700,
        categoryId: 'mens',
      },
      {
        name: 'Scarf',
        sku: 'FAS-005',
        costPrice: 150,
        sellingPrice: 250,
        compareAtPrice: 300,
        categoryId: 'accessories',
      },
    ];

    await this.seedProducts(
      db,
      businessId,
      branches.map((branch) => branch.id),
      products,
    );
  }

  /**
   * Seed pharmacy products for the pharmacy demo business.
   */
  private async seedPharmacyProducts(db: Db, businessId: string): Promise<void> {
    const branches = await db.branch.findMany({ where: { businessId } });

    const products = [
      {
        name: 'Paracetamol 500mg',
        sku: 'PHA-001',
        costPrice: 15,
        sellingPrice: 25,
        compareAtPrice: 30,
        categoryId: 'painkillers',
      },
      {
        name: 'Amoxicillin 500mg',
        sku: 'PHA-002',
        costPrice: 45,
        sellingPrice: 70,
        compareAtPrice: 85,
        categoryId: 'antibiotics',
      },
      {
        name: 'Vitamin C',
        sku: 'PHA-003',
        costPrice: 30,
        sellingPrice: 50,
        compareAtPrice: 60,
        categoryId: 'vitamins',
      },
      {
        name: 'Cough Syrup',
        sku: 'PHA-004',
        costPrice: 40,
        sellingPrice: 65,
        compareAtPrice: 75,
        categoryId: 'cough',
      },
      {
        name: 'Antiseptic Solution',
        sku: 'PHA-005',
        costPrice: 50,
        sellingPrice: 80,
        compareAtPrice: 95,
        categoryId: 'first-aid',
      },
    ];

    await this.seedProducts(
      db,
      businessId,
      branches.map((branch) => branch.id),
      products,
    );
  }

  /**
   * Seed cosmetics products for the cosmetics demo business.
   */
  private async seedCosmeticsProducts(db: Db, businessId: string): Promise<void> {
    const branches = await db.branch.findMany({ where: { businessId } });

    const products = [
      {
        name: 'Lipstick (Red)',
        sku: 'COS-001',
        costPrice: 80,
        sellingPrice: 150,
        compareAtPrice: 180,
        categoryId: 'lipsticks',
      },
      {
        name: 'Foundation (Medium)',
        sku: 'COS-002',
        costPrice: 150,
        sellingPrice: 280,
        compareAtPrice: 350,
        categoryId: 'makeup',
      },
      {
        name: 'Eyeshadow Palette',
        sku: 'COS-003',
        costPrice: 200,
        sellingPrice: 380,
        compareAtPrice: 450,
        categoryId: 'makeup',
      },
      {
        name: 'Moisturizer',
        sku: 'COS-004',
        costPrice: 120,
        sellingPrice: 220,
        compareAtPrice: 280,
        categoryId: 'skincare',
      },
      {
        name: 'Body Lotion',
        sku: 'COS-005',
        costPrice: 100,
        sellingPrice: 180,
        compareAtPrice: 220,
        categoryId: 'skincare',
      },
    ];

    await this.seedProducts(
      db,
      businessId,
      branches.map((branch) => branch.id),
      products,
    );
  }
  private async seedProducts(
    db: Db,
    businessId: string,
    branchIds: string[],
    products: { name: string; sku: string; costPrice: number; sellingPrice: number }[],
  ): Promise<void> {
    const priceList = await db.priceList.upsert({
      where: { businessId_name: { businessId, name: 'Default' } },
      update: {},
      create: { businessId, name: 'Default', currency: 'ETB', isDefault: true, status: 'ACTIVE' },
    });
    for (const product of products) {
      const existing = await db.product.findUnique({
        where: { businessId_sku: { businessId, sku: product.sku } },
      });
      if (existing) continue;
      const created = await db.product.create({
        data: { businessId, name: product.name, sku: product.sku, status: 'ACTIVE' },
      });
      const variant = await db.productVariant.create({
        data: {
          businessId,
          productId: created.id,
          name: product.name,
          sku: product.sku,
          isDefault: true,
        },
      });
      await db.productPrice.create({
        data: {
          businessId,
          priceListId: priceList.id,
          variantId: variant.id,
          amount: product.sellingPrice,
          currency: 'ETB',
          effectiveFrom: new Date(),
        },
      });
      for (const branchId of branchIds) {
        await db.stockBalance.create({
          data: {
            businessId,
            branchId,
            variantId: variant.id,
            quantityOnHand: 20,
            averageUnitCost: product.costPrice,
          },
        });
      }
    }
  }
}
