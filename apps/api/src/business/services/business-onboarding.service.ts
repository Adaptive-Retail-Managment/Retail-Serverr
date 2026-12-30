import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateBusinessDto } from '../dto/create-business.dto';
import { UpdateBusinessDto } from '../dto/update-business.dto';
import { IndustrySeedService } from './industry-seed.service';

export interface CreatedBusiness {
  business: { id: string; name: string; businessType: string; status: string };
  membership: { id: string; role: string; branchAccess: 'all' | string[] };
  branch: { id: string; name: string; code: string };
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug.length >= 2 ? slug : 'business';
}

/**
 * Business onboarding: creates Business + Owner Membership + first Branch +
 * BusinessConfiguration in ONE transaction, then links the circular
 * Business.ownerMembershipId relation.
 */
@Injectable()
export class BusinessOnboardingService {
  private readonly logger = new Logger(BusinessOnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly industrySeed: IndustrySeedService,
  ) {}

  async createBusiness(userId: string, dto: CreateBusinessDto): Promise<CreatedBusiness> {
    // Platform-level gates (PlatformSetting is authoritative; both default
    // to permissive when unset so existing deployments are unaffected).
    const [creationSetting, capSetting] = await Promise.all([
      this.prisma.platformSetting.findUnique({
        where: { key: 'platform.business_creation_enabled' },
        select: { value: true },
      }),
      this.prisma.platformSetting.findUnique({
        where: { key: 'platform.max_businesses_per_owner' },
        select: { value: true },
      }),
    ]);
    if (creationSetting?.value === false) {
      throw new ForbiddenException('Business creation is currently disabled on this platform');
    }
    const cap =
      typeof capSetting?.value === 'number'
        ? capSetting.value
        : (capSetting?.value as { value?: number } | null)?.value;
    if (typeof cap === 'number' && cap >= 0) {
      const owned = await this.prisma.membership.count({
        where: { userId, isOwner: true, status: 'ACTIVE' },
      });
      if (owned >= cap) {
        throw new ForbiddenException(
          `Business limit reached — your account can own at most ${cap} businesses`,
        );
      }
    }

    const ownerRole = await this.prisma.role.findFirst({
      where: { businessId: null, isSystem: true, code: 'OWNER' },
      select: { id: true },
    });
    if (!ownerRole) {
      throw new BadRequestException(
        'Platform roles are not initialized — run the platform init script first',
      );
    }

    const currency = (dto.currency ?? 'ETB').toUpperCase();
    const timezone = dto.timezone ?? 'Africa/Addis_Ababa';
    const branchCode = dto.firstBranch.code.toUpperCase();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Unique slug: base slug plus -2, -3, … on collision.
        const base = slugify(dto.name);
        let slug = base;
        for (let attempt = 2; ; attempt++) {
          const clash = await tx.business.findUnique({ where: { slug }, select: { id: true } });
          if (!clash) break;
          slug = `${base}-${attempt}`;
        }

        const business = await tx.business.create({
          data: {
            // Business.id must be supplied explicitly: the model's composite
            // owner-membership relation (@@unique([id, ownerMembershipId]))
            // prevents Prisma Client from auto-generating @default(uuid(7)).
            id: randomUUID(),
            name: dto.name.trim(),
            slug,
            type: dto.businessType,
            status: 'ACTIVE',
            defaultCurrency: currency,
            timezone,
          },
          select: { id: true, name: true, type: true, status: true },
        });

        // Owner membership (circular ownerMembershipId resolved after).
        const membership = await tx.membership.create({
          data: {
            businessId: business.id,
            userId,
            roleId: ownerRole.id,
            status: 'ACTIVE',
            isOwner: true,
            joinedAt: new Date(),
          },
          select: { id: true },
        });

        const branch = await tx.branch.create({
          data: {
            businessId: business.id,
            name: dto.firstBranch.name.trim(),
            code: branchCode,
          },
          select: { id: true, name: true, code: true },
        });

        await tx.business.update({
          where: { id: business.id },
          data: { ownerMembershipId: membership.id },
        });

        await tx.businessConfiguration.create({
          data: {
            businessId: business.id,
            businessType: dto.businessType,
            currency,
            timezone,
          },
        });

        // Industry starter catalog (categories, units, attribute definitions)
        // inside the same transaction — idempotent upserts only.
        await this.industrySeed.seedBusinessCatalog(business.id, dto.businessType, tx);

        return { business, membership, branch };
      });

      this.logger.log(`Business created: ${created.business.id} by user ${userId}`);
      return {
        business: {
          id: created.business.id,
          name: created.business.name,
          businessType: created.business.type,
          status: created.business.status,
        },
        membership: { id: created.membership.id, role: 'OWNER', branchAccess: 'all' },
        branch: created.branch,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('A conflicting record already exists for this business');
      }
      throw error;
    }
  }

  /**
   * Update business information.
   * Restricted to OWNER members of that business.
   */
  async updateBusiness(
    userId: string,
    businessId: string,
    dto: UpdateBusinessDto,
  ) {
    const membership = await this.prisma.membership.findFirst({
      where: {
        userId,
        businessId,
        status: 'ACTIVE',
        isOwner: true,
      },
    });

    if (!membership) {
      throw new ForbiddenException('Only business owners can update business information');
    }

    const business = await this.prisma.business.update({
      where: { id: businessId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.phone !== undefined && { phone: dto.phone }),
        ...(dto.email !== undefined && { email: dto.email }),
        ...(dto.address !== undefined && { address: dto.address }),
      },
    });

    this.logger.log(`Business updated: ${businessId} by user ${userId}`);

    return business;
  }
}
