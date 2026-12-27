import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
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

  constructor(private readonly config: ConfigService) {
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
  ): Promise<void> {
    const expiryDays = 7;
    const { subject, html, text } = generateInvitationEmail({
      inviterName,
      businessName,
      roleName,
      invitationUrl,
      expiryDays,
    });

    await this.sendEmail({ to, toName: '', subject, html, text });
  }
}
