import { Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, NotificationSeverity, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { EmailService } from '../email/email.service';

export interface CreateNotificationInput {
  businessId: string;
  recipientUserId: string;
  branchId?: string | null;
  category: string;
  title: string;
  body: string;
  severity?: NotificationSeverity;
  entityType?: string | null;
  entityId?: string | null;
  /** Stable key — duplicate notifications with the same key are silently dropped. */
  dedupeKey?: string | null;
  expiresAt?: Date | null;
}

/**
 * NotificationService — the single write path for all in-app and email notifications.
 *
 * Before creating each notification it checks the user's NotificationPreference:
 *  - If IN_APP is enabled (or no preference row exists) it creates a Notification row.
 *  - If EMAIL is enabled (or no preference row exists) it sends a transactional email.
 *
 * Delivery never throws: a failed email or a duplicate dedupeKey is logged
 * and silently absorbed so the calling transaction is never rolled back due
 * to notification failures.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  /**
   * Create a notification for a single user.
   * Checks preferences before writing/sending — respects opt-outs.
   */
  async notify(input: CreateNotificationInput): Promise<void> {
    try {
      const prefs = await this.prisma.notificationPreference.findMany({
        where: { userId: input.recipientUserId, category: input.category },
        select: { channel: true, isEnabled: true },
      });

      const prefMap = new Map(prefs.map((p) => [p.channel as string, p.isEnabled]));

      // Default: enabled when no preference row exists
      const inAppEnabled = prefMap.has('IN_APP') ? prefMap.get('IN_APP')! : true;
      const emailEnabled = prefMap.has('EMAIL') ? prefMap.get('EMAIL')! : true;

      if (inAppEnabled) {
        await this.createInAppNotification(input);
      }

      if (emailEnabled) {
        await this.sendEmailNotification(input);
      }
    } catch (err) {
      this.logger.error(
        `Failed to deliver notification (category=${input.category}, user=${input.recipientUserId}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Notify all OWNER and MANAGER members of a business.
   * Useful for business-wide events (low stock, subscription changes).
   */
  async notifyBusinessManagers(
    businessId: string,
    input: Omit<CreateNotificationInput, 'businessId' | 'recipientUserId'>,
  ): Promise<void> {
    try {
      const memberships = await this.prisma.membership.findMany({
        where: {
          businessId,
          status: 'ACTIVE',
          role: { code: { in: ['OWNER', 'MANAGER'] } },
        },
        select: { userId: true },
      });

      await Promise.allSettled(
        memberships.map((m) =>
          this.notify({
            businessId,
            recipientUserId: m.userId,
            ...input,
            dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${m.userId}` : null,
          }),
        ),
      );
    } catch (err) {
      this.logger.error(
        `Failed to notify managers for business ${businessId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async createInAppNotification(input: CreateNotificationInput): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          businessId: input.businessId,
          recipientUserId: input.recipientUserId,
          branchId: input.branchId ?? null,
          channel: NotificationChannel.IN_APP,
          severity: input.severity ?? NotificationSeverity.INFO,
          category: input.category,
          title: input.title,
          body: input.body,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          dedupeKey: input.dedupeKey ?? null,
          expiresAt: input.expiresAt ?? null,
        } as Prisma.NotificationUncheckedCreateInput,
      });
    } catch (err) {
      // P2002 = unique constraint (businessId, dedupeKey) — duplicate, ignore
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.debug(
          `Duplicate notification suppressed: dedupeKey=${input.dedupeKey ?? 'none'}`,
        );
        return;
      }
      throw err;
    }
  }

  private async sendEmailNotification(input: CreateNotificationInput): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: input.recipientUserId },
        select: { email: true, firstName: true, lastName: true },
      });
      if (!user) return;

      const fullName = `${user.firstName} ${user.lastName}`.trim();
      await this.email.sendNotificationEmail(user.email, fullName, input.title, input.body);
    } catch (err) {
      // Email delivery failures must never surface to callers
      this.logger.warn(
        `Notification email failed (user=${input.recipientUserId}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * List recent unread in-app notifications for a user.
   * Returns newest-first, capped at 50.
   */
  async listForUser(
    userId: string,
    businessId: string,
    limit = 50,
  ): Promise<
    {
      id: string;
      category: string;
      title: string;
      body: string;
      severity: string;
      isRead: boolean;
      createdAt: string;
    }[]
  > {
    const rows = await this.prisma.notification.findMany({
      where: {
        recipientUserId: userId,
        businessId,
        channel: NotificationChannel.IN_APP,
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 100),
      select: {
        id: true,
        category: true,
        title: true,
        body: true,
        severity: true,
        status: true,
        createdAt: true,
      },
    });

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      body: r.body,
      severity: r.severity,
      isRead: r.status === 'READ',
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /**
   * Mark specific notification IDs as read for a user.
   * Only marks rows that belong to this user — no cross-user leakage possible.
   */
  async markAsRead(userId: string, businessId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.prisma.notification.updateMany({
      where: {
        id: { in: ids },
        recipientUserId: userId,
        businessId,
        status: 'UNREAD',
      },
      data: {
        status: 'READ',
        readAt: new Date(),
      },
    });
  }

  /** Count of unread in-app notifications for a user. */
  async unreadCount(userId: string, businessId: string): Promise<number> {
    return this.prisma.notification.count({
      where: {
        recipientUserId: userId,
        businessId,
        channel: NotificationChannel.IN_APP,
        status: 'UNREAD',
      },
    });
  }
}
