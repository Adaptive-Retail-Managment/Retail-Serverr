import { SessionService } from './session.service';
import type { PrismaService } from '../../database/prisma.service';
import type { JwtService } from './jwt.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    userSession: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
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

const MOCK_SESSION = {
  id: 'sess-1',
  userId: 'user-1',
  familyId: 'fam-1',
  refreshHash: 'hash-1',
  revokedAt: null,
  expiresAt: new Date(Date.now() + 3600_000),
};

// ---------------------------------------------------------------------------
// SessionService.createSession
// ---------------------------------------------------------------------------

describe('SessionService.createSession', () => {
  it('creates a new session with family ID, refresh hash, and raw token', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.generateRefreshToken as jest.Mock).mockResolvedValue('raw-refresh-token');
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hashed-token');
    (prisma.userSession.create as jest.Mock).mockResolvedValue(MOCK_SESSION);

    const service = new SessionService(prisma, jwt);
    const result = await service.createSession('user-1');

    expect(result).toMatchObject({
      familyId: expect.any(String),
      refreshHash: 'hashed-token',
      refreshToken: 'raw-refresh-token',
    });
    expect(prisma.userSession.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        familyId: expect.any(String),
        refreshHash: 'hashed-token',
        expiresAt: expect.any(Date),
      },
    });
  });

  it('throws an error when session creation fails', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.generateRefreshToken as jest.Mock).mockResolvedValue('token');
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash');
    (prisma.userSession.create as jest.Mock).mockRejectedValue(new Error('DB error'));

    const service = new SessionService(prisma, jwt);

    await expect(service.createSession('user-1')).rejects.toThrow('Session creation failed');
  });
});

// ---------------------------------------------------------------------------
// SessionService.validateSession
// ---------------------------------------------------------------------------

describe('SessionService.validateSession', () => {
  it('returns session when refresh token is valid and session exists', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.verifyRefreshToken as jest.Mock).mockResolvedValue(true);
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(MOCK_SESSION);

    const service = new SessionService(prisma, jwt);
    const result = await service.validateSession('valid-token');

    expect(result).not.toBeNull();
    expect(result?.session).toMatchObject({
      id: 'sess-1',
      userId: 'user-1',
      familyId: 'fam-1',
    });
    expect(result?.refreshToken).toBe('valid-token');
  });

  it('returns null when refresh token signature is invalid', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.verifyRefreshToken as jest.Mock).mockResolvedValue(false);

    const service = new SessionService(prisma, jwt);
    const result = await service.validateSession('invalid-token');

    expect(result).toBeNull();
    expect(prisma.userSession.findFirst).not.toHaveBeenCalled();
  });

  it('returns null when session is not found in database', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.verifyRefreshToken as jest.Mock).mockResolvedValue(true);
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(null);

    const service = new SessionService(prisma, jwt);
    const result = await service.validateSession('valid-but-unknown-token');

    expect(result).toBeNull();
  });

  it('returns null when session is already revoked (query excludes revoked)', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.verifyRefreshToken as jest.Mock).mockResolvedValue(true);
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    // The query excludes revoked sessions, so findFirst returns null
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(null);

    const service = new SessionService(prisma, jwt);
    const result = await service.validateSession('revoked-token');

    expect(result).toBeNull();
    // Verify the query filters for revokedAt: null
    expect(prisma.userSession.findFirst).toHaveBeenCalledWith({
      where: {
        refreshHash: 'hash-1',
        revokedAt: null,
        expiresAt: { gte: expect.any(Date) },
      },
    });
  });

  it('returns null when session is expired (query excludes expired)', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.verifyRefreshToken as jest.Mock).mockResolvedValue(true);
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    // The query excludes expired sessions, so findFirst returns null
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(null);

    const service = new SessionService(prisma, jwt);
    const result = await service.validateSession('expired-token');

    expect(result).toBeNull();
    // Verify the query filters for expiresAt >= now
    expect(prisma.userSession.findFirst).toHaveBeenCalledWith({
      where: {
        refreshHash: 'hash-1',
        revokedAt: null,
        expiresAt: { gte: expect.any(Date) },
      },
    });
  });
});

// ---------------------------------------------------------------------------
// SessionService.rotateRefreshToken
// ---------------------------------------------------------------------------

describe('SessionService.rotateRefreshToken', () => {
  it('rotates token: revokes old, creates new in same family', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(MOCK_SESSION);
    (jwt.generateRefreshToken as jest.Mock).mockResolvedValue('new-token');
    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('new-hash');
    (prisma.userSession.update as jest.Mock).mockResolvedValue(MOCK_SESSION);
    (prisma.userSession.create as jest.Mock).mockResolvedValue({
      ...MOCK_SESSION,
      id: 'sess-2',
    });

    const service = new SessionService(prisma, jwt);
    const result = await service.rotateRefreshToken('old-token');

    expect(result).not.toBeNull();
    expect(result?.newRefreshToken).toBe('new-token');
    expect(result?.session).toMatchObject({
      id: 'sess-2',
      userId: 'user-1',
      familyId: 'fam-1',
    });
    expect(prisma.userSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('returns null when token not found (possible reuse)', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue(null);

    const service = new SessionService(prisma, jwt);
    const result = await service.rotateRefreshToken('unknown-token');

    expect(result).toBeNull();
  });

  it('detects reuse: revokes entire family when token already revoked', async () => {
    const prisma = mockPrisma();
    const jwt = mockJwtSvc();

    (jwt.hashRefreshToken as jest.Mock).mockResolvedValue('hash-1');
    (prisma.userSession.findFirst as jest.Mock).mockResolvedValue({
      ...MOCK_SESSION,
      revokedAt: new Date(),
    });
    (prisma.userSession.updateMany as jest.Mock).mockResolvedValue({ count: 3 });

    const service = new SessionService(prisma, jwt);
    const result = await service.rotateRefreshToken('reused-token');

    expect(result).toBeNull();
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

// ---------------------------------------------------------------------------
// SessionService.revokeSession
// ---------------------------------------------------------------------------

describe('SessionService.revokeSession', () => {
  it('revokes a specific session by ID', async () => {
    const prisma = mockPrisma();
    (prisma.userSession.update as jest.Mock).mockResolvedValue(MOCK_SESSION);

    const service = new SessionService(prisma, mockJwtSvc());
    await service.revokeSession('sess-1');

    expect(prisma.userSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

// ---------------------------------------------------------------------------
// SessionService.revokeFamily
// ---------------------------------------------------------------------------

describe('SessionService.revokeFamily', () => {
  it('revokes all sessions in a family', async () => {
    const prisma = mockPrisma();
    (prisma.userSession.updateMany as jest.Mock).mockResolvedValue({ count: 5 });

    const service = new SessionService(prisma, mockJwtSvc());
    await service.revokeFamily('fam-1');

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

// ---------------------------------------------------------------------------
// SessionService.revokeAllUserSessions
// ---------------------------------------------------------------------------

describe('SessionService.revokeAllUserSessions', () => {
  it('revokes all sessions for a user', async () => {
    const prisma = mockPrisma();
    (prisma.userSession.updateMany as jest.Mock).mockResolvedValue({ count: 3 });

    const service = new SessionService(prisma, mockJwtSvc());
    await service.revokeAllUserSessions('user-1');

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

// ---------------------------------------------------------------------------
// SessionService.cleanupExpiredSessions
// ---------------------------------------------------------------------------

describe('SessionService.cleanupExpiredSessions', () => {
  it('deletes expired sessions and returns count', async () => {
    const prisma = mockPrisma();
    (prisma.userSession.deleteMany as jest.Mock).mockResolvedValue({ count: 10 });

    const service = new SessionService(prisma, mockJwtSvc());
    const count = await service.cleanupExpiredSessions();

    expect(count).toBe(10);
    expect(prisma.userSession.deleteMany).toHaveBeenCalledWith({
      where: {
        expiresAt: { lt: expect.any(Date) },
      },
    });
  });

  it('returns 0 when no expired sessions exist', async () => {
    const prisma = mockPrisma();
    (prisma.userSession.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });

    const service = new SessionService(prisma, mockJwtSvc());
    const count = await service.cleanupExpiredSessions();

    expect(count).toBe(0);
  });
});
