import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import type { PasswordService } from './password.service';
import type { JwtService } from './jwt.service';
import type { SessionService } from './session.service';
import type { PrismaService } from '../../database/prisma.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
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

const ACTIVE_USER = {
  id: 'user-1',
  email: 'test@example.com',
  fullName: 'Test User',
  status: 'ACTIVE' as const,
  credential: { passwordHash: 'hashed' },
  lastLoginAt: null,
};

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

    const service = new AuthService(prisma, password, jwt, session);
    const result = await service.login({ email: 'test@example.com', password: 'pass' });

    expect(result.accessToken).toBe('access-token');
    expect(result.refreshToken).toBe('refresh-token');
    expect(result.user).toMatchObject({ id: 'user-1', email: 'test@example.com' });
  });

  it('throws UnauthorizedException when user is not found', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(prisma, mockPassword(), mockJwtSvc(), mockSession());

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

    const service = new AuthService(prisma, mockPassword(), mockJwtSvc(), mockSession());

    await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when user has no credential record', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ ...ACTIVE_USER, credential: null });

    const service = new AuthService(prisma, mockPassword(), mockJwtSvc(), mockSession());

    await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when password is wrong', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(ACTIVE_USER);
    (password.verify as jest.Mock).mockResolvedValue(false);

    const service = new AuthService(prisma, password, mockJwtSvc(), mockSession());

    await expect(service.login({ email: 'x@x.com', password: 'wrong' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('error message for missing user is the same as for wrong password (no enumeration)', async () => {
    const prisma = mockPrisma();
    const password = mockPassword();

    // Missing user
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    const service = new AuthService(prisma, password, mockJwtSvc(), mockSession());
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

    const service = new AuthService(mockPrisma(), mockPassword(), jwt, session);
    const result = await service.refresh('old-token');

    expect(result.accessToken).toBe('new-access');
    expect(result.refreshToken).toBe('new-token');
  });

  it('throws UnauthorizedException when refresh token is invalid', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);

    await expect(service.refresh('bad-token')).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException on reuse detection (rotateRefreshToken returns null)', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue({
      session: { id: 's1', userId: 'user-1', familyId: 'fam-1' },
      refreshToken: 'old-token',
    });
    (session.rotateRefreshToken as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);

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

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);
    await service.logoutSession('user-1', 'token');

    expect(session.revokeSession).toHaveBeenCalledWith('sess-1');
  });

  it('is a no-op when the refresh token is invalid or expired', async () => {
    const session = mockSession();
    (session.validateSession as jest.Mock).mockResolvedValue(null);

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);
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

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);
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

    const service = new AuthService(mockPrisma(), mockPassword(), mockJwtSvc(), session);
    await service.logoutAll('user-1');

    expect(session.revokeAllUserSessions).toHaveBeenCalledWith('user-1');
  });
});
