import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { EmailService } from './email.service';

describe('EmailService password reset URLs', () => {
  it('uses the configured application URL and URL-encodes the token', () => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'APP_BASE_URL' ? 'https://modern-manage.vercel.app/' : '',
      ),
    } as unknown as ConfigService;
    const service = new EmailService(config, {} as PrismaService);

    expect(service.createPasswordResetUrl('token+/=')).toBe(
      'https://modern-manage.vercel.app/reset-password?token=token%2B%2F%3D',
    );
  });
});
