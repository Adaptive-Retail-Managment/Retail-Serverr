import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';
import { BusinessOnboardingService } from './business-onboarding.service';
import type { CreateBusinessDto } from '../dto/create-business.dto';

const USER_ID = 'user-1';

const VALID_DTO: CreateBusinessDto = {
  name: 'Selam Mart',
  businessType: 'GROCERY',
  currency: 'ETB',
  timezone: 'Africa/Addis_Ababa',
  firstBranch: { name: 'Main Branch', code: 'MAIN' },
};

function setup(roleFound = true) {
  const tx = {
    business: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        id: 'biz-1',
        name: 'Selam Mart',
        type: 'GROCERY',
        status: 'ACTIVE',
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    membership: {
      create: jest.fn().mockResolvedValue({ id: 'mem-1' }),
    },
    branch: {
      create: jest.fn().mockResolvedValue({ id: 'br-1', name: 'Main Branch', code: 'MAIN' }),
    },
    businessConfiguration: {
      create: jest.fn().mockResolvedValue({ id: 'cfg-1' }),
    },
  };
  const prisma = {
    role: {
      findFirst: jest.fn().mockResolvedValue(roleFound ? { id: 'role-owner' } : null),
    },
    $transaction: jest.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  } as unknown as jest.Mocked<PrismaService>;
  return { prisma, tx };
}

describe('BusinessOnboardingService.createBusiness', () => {
  it('creates business, owner membership, branch and configuration in one transaction', async () => {
    const { prisma, tx } = setup();
    const service = new BusinessOnboardingService(prisma);

    const result = await service.createBusiness(USER_ID, VALID_DTO);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.business.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Selam Mart',
          type: 'GROCERY',
          status: 'ACTIVE',
          slug: 'selam-mart',
        }),
      }),
    );
    expect(tx.membership.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessId: 'biz-1',
          userId: USER_ID,
          roleId: 'role-owner',
          status: 'ACTIVE',
          isOwner: true,
        }),
      }),
    );
    expect(tx.branch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ businessId: 'biz-1', code: 'MAIN' }),
      }),
    );
    // Circular owner link resolved inside the same transaction.
    expect(tx.business.update).toHaveBeenCalledWith({
      where: { id: 'biz-1' },
      data: { ownerMembershipId: 'mem-1' },
    });
    expect(tx.businessConfiguration.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ businessId: 'biz-1', businessType: 'GROCERY' }),
      }),
    );
    expect(result).toEqual({
      business: { id: 'biz-1', name: 'Selam Mart', businessType: 'GROCERY', status: 'ACTIVE' },
      membership: { id: 'mem-1', role: 'OWNER', branchAccess: 'all' },
      branch: { id: 'br-1', name: 'Main Branch', code: 'MAIN' },
    });
  });

  it('generates a unique slug on collision', async () => {
    const { prisma, tx } = setup();
    tx.business.findUnique
      .mockResolvedValueOnce({ id: 'other' }) // selam-mart taken
      .mockResolvedValueOnce(null); // selam-mart-2 free
    const service = new BusinessOnboardingService(prisma);

    await service.createBusiness(USER_ID, VALID_DTO);

    expect(tx.business.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ slug: 'selam-mart-2' }),
      }),
    );
  });

  it('fails clearly when platform roles are not initialized', async () => {
    const { prisma } = setup(false);
    const service = new BusinessOnboardingService(prisma);
    await expect(service.createBusiness(USER_ID, VALID_DTO)).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uppercases currency and branch code', async () => {
    const { prisma, tx } = setup();
    const service = new BusinessOnboardingService(prisma);
    await service.createBusiness(USER_ID, {
      ...VALID_DTO,
      currency: 'etb',
      firstBranch: { name: 'Main', code: 'main' },
    });
    expect(tx.branch.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ code: 'MAIN' }) }),
    );
    expect(tx.businessConfiguration.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currency: 'ETB' }) }),
    );
  });
});
