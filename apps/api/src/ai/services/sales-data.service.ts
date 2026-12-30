import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

export interface DailySalesPoint {
  date: string; // ISO date YYYY-MM-DD
  quantity: number;
}

export interface ProductSalesHistory {
  productId: string;
  variantId?: string;
  productName: string;
  productSku: string;
  branchId: string;
  branchName: string;
  dailySales: DailySalesPoint[];
  totalQuantity: number;
  daysWithSales: number;
  firstSaleDate: string | null;
  lastSaleDate: string | null;
}

export interface SalesSummary {
  businessId: string;
  branchId?: string;
  startDate: string;
  endDate: string;
  totalSales: number;
  totalRevenue: number;
  currency: string;
  averageDailySales: number;
  uniqueProducts: number;
}

/**
 * Sales data aggregation service for AI forecasting and intelligence.
 *
 * Responsibilities:
 * - Retrieve historical sales data
 * - Aggregate by product, variant, branch, time period
 * - Build daily sales series for forecasting
 * - Calculate sales statistics
 * - Enforce business and branch isolation
 *
 * Performance:
 * - Uses indexed queries
 * - Limits date ranges to prevent excessive data
 * - Caches expensive aggregations (future)
 */
@Injectable()
export class SalesDataService {
  private readonly logger = new Logger(SalesDataService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get daily sales history for a product variant in a specific branch.
   * Returns zero-filled daily series for the specified period.
   *
   * @param businessId - Business ID (tenant isolation)
   * @param productId - Product ID
   * @param variantId - Variant ID (optional)
   * @param branchId - Branch ID
   * @param days - Number of days of history (default 84, max 365)
   * @returns Daily sales series
   */
  async getProductDailySales(
    businessId: string,
    productId: string,
    variantId: string | null,
    branchId: string,
    days = 84,
  ): Promise<DailySalesPoint[]> {
    const maxDays = Math.min(days, 365);
    const endDate = new Date();
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - maxDays + 1);

    // SaleLine rows are keyed by variantId — resolve the product's
    // variants up front so a productId-only query still works.
    let variantIds: string[];
    if (variantId) {
      variantIds = [variantId];
    } else {
      const variants = await this.prisma.productVariant.findMany({
        where: { businessId, productId },
        select: { id: true },
      });
      variantIds = variants.map((v) => v.id);
      if (variantIds.length === 0) {
        return [];
      }
    }

    // Query actual sales
    const sales = await this.prisma.saleLine.findMany({
      where: {
        businessId,
        variantId: { in: variantIds },
        sale: {
          businessId,
          branchId,
          completedAt: {
            gte: startDate,
            lte: endDate,
          },
          status: 'COMPLETED',
        },
      },
      select: {
        quantity: true,
        sale: {
          select: {
            completedAt: true,
          },
        },
      },
    });

    // Aggregate by date
    const dateMap = new Map<string, number>();
    for (const item of sales) {
      const date = item.sale.completedAt?.toISOString().slice(0, 10);
      if (date) {
        dateMap.set(date, (dateMap.get(date) || 0) + Number(item.quantity));
      }
    }

    // Build zero-filled series
    const series: DailySalesPoint[] = [];
    for (let i = 0; i < maxDays; i++) {
      const date = new Date(startDate);
      date.setDate(date.getDate() + i);
      const isoDate = date.toISOString().slice(0, 10);
      series.push({
        date: isoDate,
        quantity: dateMap.get(isoDate) || 0,
      });
    }

    return series;
  }

  /**
   * Get sales history for multiple products in a branch.
   * Useful for batch forecasting and analysis.
   *
   * @param businessId - Business ID
   * @param branchId - Branch ID
   * @param days - Number of days of history
   * @param limit - Maximum number of products to return
   * @returns Array of product sales histories
   */
  async getBranchProductSales(
    businessId: string,
    branchId: string,
    days = 84,
    limit = 100,
  ): Promise<ProductSalesHistory[]> {
    const maxDays = Math.min(days, 365);
    const endDate = new Date();
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - maxDays + 1);

    // Get top-selling variants in the branch (SaleLine is variant-keyed).
    const topVariants = await this.prisma.saleLine.groupBy({
      by: ['variantId'],
      where: {
        businessId,
        sale: {
          businessId,
          branchId,
          completedAt: {
            gte: startDate,
            lte: endDate,
          },
          status: 'COMPLETED',
        },
      },
      _sum: {
        quantity: true,
      },
      _count: {
        id: true,
      },
      orderBy: {
        _sum: {
          quantity: 'desc',
        },
      },
      take: limit,
    });

    // Resolve variants (with product info) for the top sellers.
    const variantIds = topVariants.map((v) => v.variantId);
    const variants = await this.prisma.productVariant.findMany({
      where: { businessId, id: { in: variantIds } },
      select: {
        id: true,
        sku: true,
        productId: true,
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
          },
        },
      },
    });
    const variantById = new Map(variants.map((v) => [v.id, v]));

    const branch = await this.prisma.branch.findUnique({
      where: {
        businessId_id: { businessId, id: branchId },
      },
      select: { name: true },
    });

    // Build sales histories
    const histories: ProductSalesHistory[] = [];
    for (const item of topVariants) {
      const variant = variantById.get(item.variantId);
      if (!variant) continue;

      const product = variant.product;
      const productName = product?.name || 'Unknown product';
      const productSku = variant.sku || product?.sku || '';

      const dailySales = await this.getProductDailySales(
        businessId,
        variant.productId,
        item.variantId,
        branchId,
        days,
      );

      const salesDates = dailySales.filter((d) => d.quantity > 0).map((d) => d.date);

      histories.push({
        productId: variant.productId,
        variantId: item.variantId,
        productName,
        productSku,
        branchId,
        branchName: branch?.name || branchId,
        dailySales,
        totalQuantity: Number(item._sum.quantity || 0),
        daysWithSales: salesDates.length,
        firstSaleDate: salesDates[0] || null,
        lastSaleDate: salesDates[salesDates.length - 1] || null,
      });
    }

    return histories;
  }

  /**
   * Get business-level sales summary for a time period.
   *
   * @param businessId - Business ID
   * @param branchId - Optional branch filter
   * @param days - Number of days to analyze
   * @returns Sales summary statistics
   */
  async getSalesSummary(businessId: string, branchId?: string, days = 30): Promise<SalesSummary> {
    const endDate = new Date();
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - days + 1);

    const sales = await this.prisma.sale.findMany({
      where: {
        businessId,
        branchId: branchId || undefined,
        completedAt: {
          gte: startDate,
          lte: endDate,
        },
        status: 'COMPLETED',
      },
      select: {
        total: true,
        lines: {
          select: {
            quantity: true,
            variantId: true,
          },
        },
      },
    });

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });
    const totalRevenue = sales.reduce((sum, sale) => sum + Number(sale.total), 0);
    const totalSalesCount = sales.length;
    const uniqueProducts = new Set(
      sales.flatMap((sale) => sale.lines.map((item) => item.variantId)),
    ).size;

    return {
      businessId,
      branchId,
      startDate: startDate.toISOString().slice(0, 10),
      endDate: endDate.toISOString().slice(0, 10),
      totalSales: totalSalesCount,
      totalRevenue,
      currency: business.defaultCurrency,
      averageDailySales: totalSalesCount / days,
      uniqueProducts,
    };
  }

  /**
   * Get top-selling products for a business or branch.
   *
   * @param businessId - Business ID
   * @param branchId - Optional branch filter
   * @param days - Number of days to analyze
   * @param limit - Maximum number of products
   * @returns Top products with sales data
   */
  async getTopSellingProducts(businessId: string, branchId?: string, days = 30, limit = 20) {
    const endDate = new Date();
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - days + 1);

    // Group by variant (SaleLine is variant-keyed), then resolve products.
    const topVariants = await this.prisma.saleLine.groupBy({
      by: ['variantId'],
      where: {
        businessId,
        sale: {
          businessId,
          branchId: branchId || undefined,
          completedAt: {
            gte: startDate,
            lte: endDate,
          },
          status: 'COMPLETED',
        },
      },
      _sum: {
        quantity: true,
        lineTotal: true,
      },
      _count: {
        id: true,
      },
      orderBy: {
        _sum: {
          quantity: 'desc',
        },
      },
      take: limit,
    });

    const variantIds = topVariants.map((v) => v.variantId);
    const variants = await this.prisma.productVariant.findMany({
      where: { businessId, id: { in: variantIds } },
      select: {
        id: true,
        sku: true,
        productId: true,
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
          },
        },
      },
    });
    const variantById = new Map(variants.map((v) => [v.id, v]));

    return topVariants.map((item) => {
      const variant = variantById.get(item.variantId);
      const product = variant?.product;

      return {
        productId: variant?.productId ?? product?.id ?? 'unknown',
        variantId: item.variantId,
        productName: product?.name || 'Unknown',
        productSku: variant?.sku || product?.sku || '',
        quantity: Number(item._sum.quantity || 0),
        revenue: Number(item._sum.lineTotal || 0),
        transactionCount: item._count.id,
      };
    });
  }
}
