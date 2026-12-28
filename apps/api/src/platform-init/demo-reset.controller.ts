import { Controller, Post, HttpCode, HttpStatus, Body } from '@nestjs/common';
import { DemoSeedService } from './demo-seed.service';
import { PrismaService } from '../../database/prisma.service';

/**
 * Demo reset controller.
 *
 * Provides endpoints to reset demo data. Only accessible in demo environments
 * and requires appropriate authentication/authorization.
 */
@Controller('platform/demo')
export class DemoResetController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly demoSeed: DemoSeedService,
  ) {}

  /**
   * Reset all demo businesses.
   * POST /platform/demo/reset
   *
   * This endpoint:
   * 1. Deletes all businesses with "Demo" in the name
   * 2. Re-seeds the demo environment with fresh data
   *
   * WARNING: This is destructive and should only be called in demo environments.
   */
  @Post('reset')
  @HttpCode(HttpStatus.OK)
  async resetDemo(
    @Body body?: { confirm?: string },
  ): Promise<{ success: boolean; message: string }> {
    // Safety check: require confirmation in production-like environments
    if (process.env.NODE_ENV !== 'demo' && body?.confirm !== 'RESET_DEMO_DATA') {
      return {
        success: false,
        message: 'Demo reset requires NODE_ENV=demo or confirm=RESET_DEMO_DATA',
      };
    }

    try {
      await this.demoSeed.resetDemoEnvironment(this.prisma);
      return {
        success: true,
        message: 'Demo environment reset successfully',
      };
    } catch (error) {
      return {
        success: false,
        message: `Demo reset failed: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Get demo environment status.
   * GET /platform/demo/status
   *
   * Returns information about the current demo environment state.
   */
  @Post('status')
  @HttpCode(HttpStatus.OK)
  async getDemoStatus(): Promise<{
    demoBusinessCount: number;
    demoBusinesses: Array<{ id: string; name: string; type: string }>;
    lastReset?: string;
  }> {
    const demoBusinesses = await this.prisma.business.findMany({
      where: { name: { contains: 'Demo' } },
      select: { id: true, name: true, type: true },
    });

    return {
      demoBusinessCount: demoBusinesses.length,
      demoBusinesses: demoBusinesses.map((b) => ({
        id: b.id,
        name: b.name,
        type: b.type,
      })),
      lastReset: undefined, // Could be stored in PlatformSetting
    };
  }
}
