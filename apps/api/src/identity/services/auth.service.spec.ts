import { BadRequestException, UnauthorizedException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import type { PasswordService } from './password.service';
import type { JwtService } from './jwt.service';
import type { SessionService } from './session.service';
import type { PrismaService } from '../../database/prisma.service';
import type { EmailService } from '../../email/email.service';
import type { TokenService } from '../../email/token.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    $transaction: jest.fn((callback) => callback({ user: { create: jest.fn() } })),
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
}

function mockPassword(overrides: Partial<PasswordService> = {}): jest.Mocked<PasswordService> {
  return {
    hash: jest.fn(),
    verify: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<PasswordService>;
}

function mockJwtSvc(overrides: Partial<JwtService> = {}): jest.Mocked<JwtService> {
  return {
    generateAccessToken: jest.fn(),
    generateRefreshToken: jest.fn(),
    verifyAccessToken: jest.fn(),
    verifyRefreshToken: jest.fn(),
    hashRefreshToken: jest.fn(),
    getAccessTokenTtlSeconds: jest.fn().mockReturnValue(900),
    ...overrides,
  } as unknown as jest.Mocked<JwtService>;
}

function mockSession(_overrides: Partial<SessionService> = {}): jest.Mocked<SessionService> {
  return {
    createSession: jest.fn(),
    validateSession: jest.fn(),
    rotateRefreshToken: jest.fn(),
    revokeSession: jest.fn(),
    revokeFamily: jest.fn(),
    revokeAllUserSessions: jest.fn(),
    cleanupExpiredSessions: jest.fn(),
  } as unknown as jest.Mocked<SessionService>;
}

function mockEmail(overrides: Partial<EmailService> = {}): jest.Mocked<EmailService> {
  return {
    sendVerificationEmail: jest.fn(),
    sendVerificationCodeEmail: jest.fn(),
    createPasswordResetUrl: jest.fn(
      (token: string) =>
        `https://app.example.com/reset-password?token=${encodeURIComponent(token)}`,
    ),
    sendPasswordResetEmail: jest.fn(),
    sendWelcomeEmail: jest.fn(),
    sendInvitationEmail: jest.fn(),
    isConfigured: jest.fn().mockReturnValue(true),
    ...overrides,
  } as unknown as jest.Mocked<EmailService>;
}

function mockToken(overrides: Partial<TokenService> = {}): jest.Mocked<TokenService> {
  return {
    createEmailVerificationToken: jest.fn(),
    verifyEmailVerificationToken: jest.fn(),
    createPasswordResetToken: jest.fn(),
    verifyPasswordResetToken: jest.fn(),
    invalidateEmailVerificationTokens: jest.fn(),
    invalidatePasswordResetTokens: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<TokenService>;
}

function mockConfig(overrides: Partial<ConfigService> = {}): jest.Mocked<ConfigService> {
  return {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        APP_BASE_URL: 'http://localhost:5173',
      };
      return config[key];
    }),
    ...overrides,
  } as unknown as jest.Mocked<ConfigService>;
}

const ACTIVE_USER = {
  id: 'user-1',
  email: 'test@example.com',
  firstName: 'Test',
  lastName: 'User',
  status: 'ACTIVE' as const,
  credential: { passwordHash: 'hashed' },
  lastLoginAt: null,
};

// ---------------------------------------------------------------------------
// AuthService.register
// ---------------------------------------------------------------------------

describe('AuthService.register', () => {
  it('creates a new user with hashed password', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();

    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (password.hash as jest.Mock).mockResolvedValue('hashed-password');
    (prisma.$transaction as jest.Mock).mockImplementation(async (callback) => {
      const mockTx = {
        user: {
          create: jest.fn().mockResolvedValue({
            id: 'new-user-id',
            email: 'new@example.com',
            phone: '+251911234567',
            firstName: 'New',
            lastName: 'User',
            status: 'ACTIVE',
          }),
        },
      };
      return callback(mockTx);
    });

    const service = new AuthService(
      prisma,
      password,
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.register({
      email: 'new@example.com',
      phone: '+251911234567',
      firstName: 'New',
      lastName: 'User',
      password: 'SecurePass123!',
    });

    expect(result.user).toMatchObject({
      id: 'new-user-id',
      email: 'new@example.com',
      phone: '+251911234567',
      fullName: 'New User',
      status: 'ACTIVE',
    });
    expect(password.hash).toHaveBeenCalledWith('SecurePass123!');
  });

  it('throws ConflictException when email already exists', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(ACTIVE_USER);

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(
      service.register({
        email: 'test@example.com',
        phone: '+251911234567',
        firstName: 'Test',
        lastName: 'User',
        password: 'SecurePass123!',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('throws ConflictException when phone already exists', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock)
      .mockResolvedValueOnce(null) // email check
      .mockResolvedValueOnce(ACTIVE_USER); // phone check

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(
      service.register({
        email: 'new@example.com',
        phone: '+251911234567',
        firstName: 'Test',
        lastName: 'User',
        password: 'SecurePass123!',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('creates user with phone when provided', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();

    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (password.hash as jest.Mock).mockResolvedValue('hashed-password');
    (prisma.$transaction as jest.Mock).mockImplementation(async (callback) => {
      const mockTx = {
        user: {
          create: jest.fn().mockResolvedValue({
            id: 'new-user-id',
            email: 'new@example.com',
            phone: '+251911234567',
            firstName: 'New',
            lastName: 'User',
            status: 'ACTIVE',
          }),
        },
      };
      return callback(mockTx);
    });

    const service = new AuthService(
      prisma,
      password,
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.register({
      email: 'new@example.com',
      phone: '+251911234567',
      firstName: 'New',
      lastName: 'User',
      password: 'SecurePass123!',
    });

    expect(result.user).toMatchObject({
      id: 'new-user-id',
      email: 'new@example.com',
      phone: '+251911234567',
      fullName: 'New User',
      status: 'ACTIVE',
    });
  });

  it('stores phone when provided and also checks uniqueness', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();

    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (password.hash as jest.Mock).mockResolvedValue('hashed-password');
    (prisma.$transaction as jest.Mock).mockImplementation(async (callback) => {
      const mockTx = {
        user: {
          create: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'new-user-id',
            email: data.email,
            phone: data.phone ?? null,
            firstName: data.firstName,
            lastName: data.lastName,
            status: 'ACTIVE',
          })),
        },
      };
      return callback(mockTx);
    });

    const service = new AuthService(
      prisma,
      password,
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.register({
      email: 'new@example.com',
      phone: '+251911234567',
      firstName: 'New',
      lastName: 'User',
      password: 'SecurePass123!',
    });

    // Both email and phone uniqueness checks run
    const wheres = (prisma.user.findUnique as jest.Mock).mock.calls.map(
      (call: unknown[]) => (call[0] as { where: Record<string, unknown> }).where,
    );
    expect(wheres.some((w) => 'phone' in w)).toBe(true);
    expect(result.user.phone).toBe('+251911234567');
    expect(result.user).toMatchObject({
      id: 'new-user-id',
      email: 'new@example.com',
      fullName: 'New User',
      status: 'ACTIVE',
    });
  });
});

// ---------------------------------------------------------------------------
// AuthService.getCurrentUser
// ---------------------------------------------------------------------------

describe('AuthService.getCurrentUser', () => {
  it('returns user profile when user exists', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'user-1',
      email: 'test@example.com',
      phone: '+251911234567',
      firstName: 'Test',
      lastName: 'User',
      status: 'ACTIVE',
      emailVerifiedAt: null,
      lastLoginAt: new Date(),
      createdAt: new Date(),
    });

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.getCurrentUser('user-1');

    expect(result).toMatchObject({
      id: 'user-1',
      email: 'test@example.com',
      fullName: 'Test User',
      status: 'ACTIVE',
    });
  });

  it('throws UnauthorizedException when user not found', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.getCurrentUser('nonexistent')).rejects.toThrow(UnauthorizedException);
  });
});

// ---------------------------------------------------------------------------
// AuthService.login
// ---------------------------------------------------------------------------

describe('AuthService.login', () => {
  it('returns tokens and user info on valid credentials', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();
    const jwt = mockJwtSvc();
    const session = mockSession();

    (prisma.user.findUnique as jest.Mock).mockResolvedValue(ACTIVE_USER);
    (password.verify as jest.Mock).mockResolvedValue(true);
    (jwt.generateAccessToken as jest.Mock).mockResolvedValue('access-token');
    (session.createSession as jest.Mock).mockResolvedValue({
      familyId: 'fam-1',
      refreshHash: 'hash',
      refreshToken: 'refresh-token',
    });
    (prisma.user.update as jest.Mock).mockResolvedValue(ACTIVE_USER);

    const service = new AuthService(
      prisma,
      password,
      jwt,
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.login({ email: 'test@example.com', password: 'pass' });

    expect(result.accessToken).toBe('access-token');
    expect(result.refreshToken).toBe('refresh-token');
    expect(result.user).toMatchObject({ id: 'user-1', email: 'test@example.com' });
  });

  it('throws UnauthorizedException when user is not found', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when user status is SUSPENDED', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      ...ACTIVE_USER,
      status: 'SUSPENDED',
    });

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when user has no credential record', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ ...ACTIVE_USER, credential: null });

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when password is wrong', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(ACTIVE_USER);
    (password.verify as jest.Mock).mockResolvedValue(false);

    const service = new AuthService(
      prisma,
      password,
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.login({ email: 'x@x.com', password: 'wrong' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('error message for missing user is the same as for wrong password (no enumeration)', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();

    // Missing user
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    const service = new AuthService(
      prisma,
      password,
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    let err1: UnauthorizedException | undefined;
    try {
      await service.login({ email: 'x@x.com', password: 'pass' });
    } catch (e) {
      err1 = e as UnauthorizedException;
    }

    // Wrong password
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(ACTIVE_USER);
    (password.verify as jest.Mock).mockResolvedValue(false);
    let err2: UnauthorizedException | undefined;
    try {
      await service.login({ email: 'x@x.com', password: 'wrong' });
    } catch (e) {
      err2 = e as UnauthorizedException;
    }

    expect(err1?.message).toBe(err2?.message);
  });
});

// ---------------------------------------------------------------------------
// AuthService.refresh
// ---------------------------------------------------------------------------

describe('AuthService.refresh', () => {
  it('returns new tokens when refresh token is valid', async () => {
    const session = mockSession();
    const jwt = mockJwtSvc();

    (session.validateSession as jest.Mock).mockResolvedValue({
      session: { id: 's1', userId: 'user-1', familyId: 'fam-1' },
      refreshToken: 'old-token',
    });
    (session.rotateRefreshToken as jest.Mock).mockResolvedValue({
      newRefreshToken: 'new-token',
      session: { id: 's2', userId: 'user-1', familyId: 'fam-1' },
    });
    (jwt.generateAccessToken as jest.Mock).mockResolvedValue('new-access');

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      jwt,
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.refresh('old-token');

    expect(result.accessToken).toBe('new-access');
    expect(result.refreshToken).toBe('new-token');
  });

  it('throws UnauthorizedException when refresh token is invalid', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.refresh('bad-token')).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException on reuse detection (rotateRefreshToken returns null)', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue({
      session: { id: 's1', userId: 'user-1', familyId: 'fam-1' },
      refreshToken: 'old-token',
    });
    (session.rotateRefreshToken as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.refresh('old-token')).rejects.toThrow(UnauthorizedException);
  });
});

// ---------------------------------------------------------------------------
// AuthService.logoutSession
// ---------------------------------------------------------------------------

describe('AuthService.logoutSession', () => {
  it('revokes the session when token belongs to the requesting user', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue({
      session: { id: 'sess-1', userId: 'user-1', familyId: 'fam-1' },
      refreshToken: 'token',
    });

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    await service.logoutSession('user-1', 'token');

    expect(session.revokeSession).toHaveBeenCalledWith('sess-1');
  });

  it('is a no-op when the refresh token is invalid or expired', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    await expect(service.logoutSession('user-1', 'stale-token')).resolves.toBeUndefined();

    expect(session.revokeSession).not.toHaveBeenCalled();
  });

  it('does not revoke a session that belongs to a different user', async () => {
    const session = mockSession();
    // Token is valid but belongs to user-2
    (session.validateSession as jest.Mock).mockResolvedValue({
      session: { id: 'sess-2', userId: 'user-2', familyId: 'fam-2' },
      refreshToken: 'token',
    });

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    await expect(service.logoutSession('user-1', 'token')).resolves.toBeUndefined();

    expect(session.revokeSession).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// AuthService.logoutAll
// ---------------------------------------------------------------------------

describe('AuthService.logoutAll', () => {
  it('revokes all sessions for the user', async () => {
    const session = mockSession();

    const service = new AuthService(
      mockPrisma(),
      mockPassword(),
      mockJwtSvc(),
      session,
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    await service.logoutAll('user-1');

    expect(session.revokeAllUserSessions).toHaveBeenCalledWith('user-1');
  });
});

// ---------------------------------------------------------------------------
// AuthService.updatePreferredLocale (P10)
// ---------------------------------------------------------------------------

describe('AuthService.updatePreferredLocale', () => {
  it('persists a supported locale for the user', async () => {
    const prisma = mockPrisma();
    (prisma.user.update as jest.Mock).mockResolvedValue({
      id: 'user-1',
      preferredLocale: 'am',
    });

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.updatePreferredLocale('user-1', 'am');

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { preferredLocale: 'am' },
      select: { id: true, preferredLocale: true },
    });
    expect(result).toEqual({ id: 'user-1', preferredLocale: 'am' });
  });

  it.each(['en', 'am'] as const)('accepts supported locale %s', async (locale) => {
    const prisma = mockPrisma();
    (prisma.user.update as jest.Mock).mockResolvedValue({
      id: 'user-1',
      preferredLocale: locale,
    });

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );
    const result = await service.updatePreferredLocale('user-1', locale);

    expect(result.preferredLocale).toBe(locale);
  });

  it('rejects an unsupported locale', async () => {
    const prisma = mockPrisma();
    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      mockEmail(),
      mockToken(),
      mockConfig(),
    );

    await expect(service.updatePreferredLocale('user-1', 'xx')).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('AuthService.forgotPassword', () => {
  it('sends the centrally configured reset URL without exposing the token in logs', async () => {
    const prisma = mockPrisma();
    const email = mockEmail();
    const token = mockToken();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'user-1',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
    });
    (token.createPasswordResetToken as jest.Mock).mockResolvedValue('reset token+/=');

    const service = new AuthService(
      prisma,
      mockPassword(),
      mockJwtSvc(),
      mockSession(),
      email,
      token,
      mockConfig(),
    );
    const logSpy = jest.spyOn((service as never as { logger: { log: jest.Mock } }).logger, 'log');

    await service.forgotPassword('test@example.com');

    expect(email.createPasswordResetUrl).toHaveBeenCalledWith('reset token+/=');
    expect(email.sendPasswordResetEmail).toHaveBeenCalledWith(
      'test@example.com',
      'Test User',
      'https://app.example.com/reset-password?token=reset%20token%2B%2F%3D',
    );
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('reset token');
  });
});
