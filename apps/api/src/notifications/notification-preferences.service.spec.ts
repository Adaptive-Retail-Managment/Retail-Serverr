/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException } from '@nestjs/common';
import { NotificationPreferencesService } from './notification-preferences.service';

describe('NotificationPreferencesService', () => {
  let service: NotificationPreferencesService;
  let mockPrisma: any;

  beforeEach(() => {
    mockPrisma = {
      notificationPreference: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn(),
      },
    };
    service = new NotificationPreferencesService(mockPrisma as any);
  });

  describe('getUserPreferences', () => {
    it('returns preferences ordered by channel then category', async () => {
      const prefs = [
        {
          id: '1',
          channel: 'EMAIL',
          category: 'low_stock',
          isEnabled: true,
          updatedAt: new Date(),
        },
        {
          id: '2',
          channel: 'IN_APP',
          category: 'payment',
          isEnabled: false,
          updatedAt: new Date(),
        },
      ];
      mockPrisma.notificationPreference.findMany.mockResolvedValue(prefs);

      const result = await service.getUserPreferences('user-1');

      expect(result).toEqual(prefs);
      expect(mockPrisma.notificationPreference.findMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        orderBy: [{ channel: 'asc' }, { category: 'asc' }],
      });
    });
  });

  describe('updatePreference', () => {
    it('upserts a valid channel/category pair', async () => {
      const pref = {
        id: '1',
        channel: 'IN_APP',
        category: 'low_stock',
        isEnabled: true,
        updatedAt: new Date(),
      };
      mockPrisma.notificationPreference.upsert.mockResolvedValue(pref);

      const result = await service.updatePreference('user-1', 'IN_APP', 'low_stock', true);

      expect(result).toEqual(pref);
      expect(mockPrisma.notificationPreference.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            userId: 'user-1',
            channel: 'IN_APP',
            category: 'low_stock',
            isEnabled: true,
          }),
          update: { isEnabled: true },
        }),
      );
    });

    it('throws BadRequestException for an invalid channel', async () => {
      await expect(
        service.updatePreference('user-1', 'TELEGRAM', 'low_stock', true),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException for an invalid category', async () => {
      await expect(
        service.updatePreference('user-1', 'EMAIL', 'unknown_category', true),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts all valid channels', async () => {
      mockPrisma.notificationPreference.upsert.mockResolvedValue({});
      for (const ch of ['IN_APP', 'EMAIL', 'SMS']) {
        await expect(
          service.updatePreference('user-1', ch, 'low_stock', true),
        ).resolves.not.toThrow();
      }
    });

    it('accepts all valid categories', async () => {
      mockPrisma.notificationPreference.upsert.mockResolvedValue({});
      const cats = [
        'low_stock',
        'sales_summary',
        'subscription',
        'employee_invitation',
        'business_update',
        'payment',
      ];
      for (const cat of cats) {
        await expect(
          service.updatePreference('user-1', 'IN_APP', cat, false),
        ).resolves.not.toThrow();
      }
    });
  });

  describe('resetToDefaults', () => {
    it('deletes existing preferences and creates defaults for IN_APP + EMAIL across all 6 categories', async () => {
      mockPrisma.notificationPreference.create.mockResolvedValue({});

      const result = await service.resetToDefaults('user-1');

      expect(mockPrisma.notificationPreference.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
      });
      // 2 channels × 6 categories = 12 creates
      expect(mockPrisma.notificationPreference.create).toHaveBeenCalledTimes(12);
      expect(result).toHaveLength(12);
      // All defaults are enabled
      const calls = mockPrisma.notificationPreference.create.mock.calls.map(
        (c: any[]) => c[0].data,
      );
      expect(calls.every((d: any) => d.isEnabled === true)).toBe(true);
    });
  });
});
