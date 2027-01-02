import { userName } from '../common/user-name';
import {
  Injectable,
  Logger,
  InternalServerErrorException,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BrevoClient } from '@getbrevo/brevo';
import {
  generateVerificationEmail,
  generateVerificationCodeEmail,
} from './templates/verification.template';
import { generatePasswordResetEmail } from './templates/password-reset.template';
import { generateWelcomeEmail } from './templates/welcome.template';
import { generateInvitationEmail } from './templates/invitation.template';
import { PASSWORD_RESET_TOKEN_TTL_MINUTES } from './token.service';
import { PrismaService } from '../database/prisma.service';
import { createHash } from 'crypto';

interface SendEmailParams {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly apiKey: string;
  private readonly senderEmail: string;
  private readonly senderName: string;
  private readonly client: BrevoClient;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.apiKey = this.config.get<string>('BREVO_API_KEY', '');
    this.senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL', '');
    this.senderName = this.config.get<string>('BREVO_SENDER_NAME', 'Adaptive Retail');

    // Initialize Brevo API client
    this.client = new BrevoClient({ apiKey: this.apiKey });
  }

  /**
   * Check if email service is properly configured
   */
  isConfigured(): boolean {
    return !!this.apiKey && !!this.senderEmail;
  }

  createPasswordResetUrl(token: string): string {
    const appBaseUrl = (this.config.get<string>('APP_BASE_URL') ?? '').replace(/\/+$/, '');
    return `${appBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
  }

  /**
   * Send a transactional email via Brevo
   */
  private async sendEmail(params: SendEmailParams): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn('Email service not configured - skipping email send');
      return;
    }

    try {
      const emailRequest = {
        to: [{ email: params.to, name: params.toName || '' }],
        sender: { email: this.senderEmail, name: this.senderName },
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
      };

      await this.client.transactionalEmails.sendTransacEmail(emailRequest);
      this.logger.log(`Email sent successfully to ${params.to}`);
    } catch (error) {
      this.logger.error(`Failed to send email to ${params.to}`, error);
      throw new InternalServerErrorException('Failed to send email');
    }
  }

  /**
   * Send email verification email
   */
  async sendVerificationEmail(to: string, toName: string, verificationUrl: string): Promise<void> {
    const expiryHours = 24;
    const { subject, html, text } = generateVerificationEmail({
      userName: toName,
      verificationUrl,
      expiryHours,
    });

    await this.sendEmail({ to, toName, subject, html, text });
  }

  /**
   * Send a 6-digit email verification code. The verify link carries the code
   * as a query param so it pre-fills the /verify-email form.
   */
  async sendVerificationCodeEmail(to: string, toName: string, code: string): Promise<void> {
    const appBaseUrl = (this.config.get<string>('APP_BASE_URL') ?? 'http://localhost:5175').replace(
      /\/+$/,
      '',
    );
    const verifyUrl = `${appBaseUrl}/verify-email?code=${encodeURIComponent(code)}`;
    const { subject, html, text } = generateVerificationCodeEmail({
      userName: toName,
      code,
      verifyUrl,
      expiryMinutes: 15,
    });

    await this.sendEmail({ to, toName, subject, html, text });
  }

  /**
   * Send password reset email
   */
  async sendPasswordResetEmail(to: string, toName: string, resetUrl: string): Promise<void> {
    const expiryMinutes = PASSWORD_RESET_TOKEN_TTL_MINUTES;
    const { subject, html, text } = generatePasswordResetEmail({
      userName: toName,
      resetUrl,
      expiryMinutes,
    });

    await this.sendEmail({ to, toName, subject, html, text });
  }

  /**
   * Send welcome email after successful verification
   */
  async sendWelcomeEmail(to: string, toName: string, loginUrl: string): Promise<void> {
    const { subject, html, text } = generateWelcomeEmail({
      userName: toName,
      loginUrl,
    });

    await this.sendEmail({ to, toName, subject, html, text });
  }

  /**
   * Send staff invitation email
   */
  async sendInvitationEmail(
    to: string,
    inviterName: string,
    businessName: string,
    roleName: string,
    invitationUrl: string,
    branchNames?: string[],
  ): Promise<void> {
    const expiryDays = 7;
    const { subject, html, text } = generateInvitationEmail({
      inviterName,
      businessName,
      roleName,
      invitationUrl,
      expiryDays,
      branchNames,
    });

    await this.sendEmail({ to, toName: '', subject, html, text });
  }

  /**
   * Validate an invitation token and return invitation info
   */
  async validateInvitation(token: string): Promise<{
    businessId: string;
    businessName: string;
    roleCode: string;
    roleName: string;
    email: string;
    expiresAt: Date;
    requiresRegistration: boolean;
    requiresLogin: boolean;
    branchIds: string[];
    employeeName?: string;
    employeeCode?: string;
  }> {
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash },
      include: {
        business: { select: { id: true, name: true } },
        role: { select: { code: true, name: true } },
        invitedBy: {
          include: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Invitation has already been accepted or revoked');
    }

    if (invitation.expiresAt < new Date()) {
      throw new BadRequestException('Invitation has expired');
    }

    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: invitation.email },
      select: { id: true },
    });

    // Get branch assignments from the invitation
    const branchIds: string[] = (invitation.branchAssignments as string[]) ?? [];

    // Surface the linked employee record (matched by invite email) so the
    // accept page can show the auto-generated employee code.
    const employee = await this.prisma.employee.findFirst({
      where: {
        businessId: invitation.businessId,
        email: { equals: invitation.email, mode: 'insensitive' },
      },
      select: { fullName: true, employeeCode: true },
    });

    return {
      businessId: invitation.businessId,
      businessName: invitation.business.name,
      roleCode: invitation.role.code,
      roleName: invitation.role.name,
      email: invitation.email,
      expiresAt: invitation.expiresAt,
      requiresRegistration: !existingUser,
      requiresLogin: !!existingUser,
      branchIds,
      employeeName: employee?.fullName,
      employeeCode: employee?.employeeCode,
    };
  }

  /**
   * Accept an invitation and create the membership
   */
  async acceptInvitation(
    token: string,
    userId: string,
  ): Promise<{
    businessId: string;
    membershipId: string;
    roleCode: string;
  }> {
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash },
      include: {
        business: { select: { id: true, name: true } },
        role: { select: { id: true, code: true, name: true, businessId: true } },
        invitedBy: {
          include: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Invitation has already been accepted or revoked');
    }

    if (invitation.expiresAt < new Date()) {
      throw new BadRequestException('Invitation has expired');
    }

    // Verify the user matches the invitation email
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, firstName: true, lastName: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new BadRequestException('This invitation was sent to a different email address');
    }

    // Check if user already has a membership in this business
    const existingMembership = await this.prisma.membership.findUnique({
      where: {
        businessId_userId: {
          businessId: invitation.businessId,
          userId: user.id,
        },
      },
    });

    if (existingMembership) {
      throw new ConflictException('You are already a member of this business');
    }

    // Create the membership in a transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Create membership
      // For system roles (businessId is null), roleBusinessId should be null
      // For business-scoped roles, roleBusinessId should match the business
      const membership = await tx.membership.create({
        data: {
          businessId: invitation.businessId,
          userId: user.id,
          roleId: invitation.role.id,
          roleBusinessId: invitation.role.businessId === null ? null : invitation.businessId,
          status: 'ACTIVE',
          joinedAt: new Date(),
        },
      });

      // Mark invitation as accepted
      await tx.invitation.update({
        where: { id: invitation.id },
        data: {
          status: 'ACCEPTED',
          acceptedAt: new Date(),
        },
      });

      // Link an existing employee record when one matches — either already
      // bound to this user, or a staff record created with the same email
      // that has not been given a digital account yet. This keeps a single
      // employee row per person instead of duplicating on invite accept.
      const existingEmployee = await tx.employee.findFirst({
        where: {
          businessId: invitation.businessId,
          OR: [
            { userId: user.id },
            {
              userId: null,
              email: { equals: user.email, mode: 'insensitive' },
            },
          ],
        },
      });

      let employeeId: string;
      if (!existingEmployee) {
        const employeeCount = await tx.employee.count({
          where: { businessId: invitation.businessId },
        });
        const employeeCode = `EMP-${String(employeeCount + 1).padStart(4, '0')}`;

        const employee = await tx.employee.create({
          data: {
            businessId: invitation.businessId,
            userId: user.id,
            employeeCode,
            fullName: userName(user),
            email: user.email,
            status: 'ACTIVE',
          },
        });
        employeeId = employee.id;
      } else {
        employeeId = existingEmployee.id;
        if (!existingEmployee.userId) {
          await tx.employee.update({
            where: {
              businessId_id: {
                businessId: invitation.businessId,
                id: existingEmployee.id,
              },
            },
            data: { userId: user.id },
          });
        }
      }

      // Apply branch assignments from the invitation
      const branchIds = (invitation.branchAssignments as string[]) ?? [];
      if (branchIds.length > 0) {
        for (const branchId of branchIds) {
          await tx.employeeBranchAssignment.create({
            data: {
              businessId: invitation.businessId,
              employeeId,
              branchId,
            },
          });
        }
      }

      // Also assign branch assignments to the membership
      for (const branchId of branchIds) {
        await tx.membershipBranchAssignment.create({
          data: {
            businessId: invitation.businessId,
            membershipId: membership.id,
            branchId,
          },
        });
      }

      return {
        businessId: invitation.businessId,
        membershipId: membership.id,
        roleCode: invitation.role.code,
      };
    });

    this.logger.log(
      `Invitation accepted: user ${userId} joined business ${invitation.businessId} as ${result.roleCode}`,
    );

    return result;
  }
}
