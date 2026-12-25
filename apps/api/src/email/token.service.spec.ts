import { Test, TestingModule } from '@nestjs/testing';
import { TokenService } from './token.service';
import { PrismaService } from '../database/prisma.service';

describe('TokenService', () => {
  let service: TokenService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    emailVerificationToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    passwordResetToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokenService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<TokenService>(TokenService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateTokenPair', () => {
    it('should generate token and hash', () => {
      const { token, tokenHash } = service.generateTokenPair();

      expect(token).toBeDefined();
      expect(tokenHash).toBeDefined();
      expect(token).not.toBe(tokenHash);
      expect(tokenHash).toHaveLength(64); // SHA-256 hex length
    });

    it('should generate different tokens each time', () => {
      const pair1 = service.generateTokenPair();
      const pair2 = service.generateTokenPair();

      expect(pair1.token).not.toBe(pair2.token);
      expect(pair1.tokenHash).not.toBe(pair2.tokenHash);
    });
  });

  describe('hashToken', () => {
    it('should hash token consistently', () => {
      const token = 'test-token';
      const hash1 = service.hashToken(token);
      const hash2 = service.hashToken(token);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
    });
  });

  describe('generateVerificationCode', () => {
    it('should generate 6-digit code', () => {
      const code = service.generateVerificationCode();

      expect(code).toBeDefined();
      expect(code).toHaveLength(6);
      expect(/^\d{6}$/.test(code)).toBe(true);
    });

    it('should generate different codes each time', () => {
      const code1 = service.generateVerificationCode();
      const code2 = service.generateVerificationCode();

      // High probability they're different
      expect(code1).not.toBe(code2);
    });
  });

  describe('createEmailVerificationCode', () => {
    it('should create email verification code', async () => {
      mockPrismaService.emailVerificationToken.create.mockResolvedValue({ id: '1' });

      const code = await service.createEmailVerificationCode('user-123');

      expect(code).toBeDefined();
      expect(code).toHaveLength(6);
      expect(/^\d{6}$/.test(code)).toBe(true);
      expect(mockPrismaService.emailVerificationToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-123',
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      });
    });
  });

  describe('verifyEmailVerificationCode', () => {
    it('should verify valid code', async () => {
      const mockRecord = {
        id: '1',
        userId: 'user-123',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 3600000),
      };
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(mockRecord);
      mockPrismaService.emailVerificationToken.update.mockResolvedValue(mockRecord);

      const userId = await service.verifyEmailVerificationCode('123456');

      expect(userId).toBe('user-123');
      expect(mockPrismaService.emailVerificationToken.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { consumedAt: expect.any(Date) },
        }),
      );
    });

    it('should return null for invalid code', async () => {
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(null);

      const userId = await service.verifyEmailVerificationCode('000000');

      expect(userId).toBeNull();
    });

    it('should return null for consumed code', async () => {
      const mockRecord = {
        id: '1',
        userId: 'user-123',
        consumedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      };
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(mockRecord);

      const userId = await service.verifyEmailVerificationCode('123456');

      expect(userId).toBeNull();
    });

    it('should return null for expired code', async () => {
      const mockRecord = {
        id: '1',
        userId: 'user-123',
        consumedAt: null,
        expiresAt: new Date(Date.now() - 3600000),
      };
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(mockRecord);

      const userId = await service.verifyEmailVerificationCode('123456');

      expect(userId).toBeNull();
    });
  });

  describe('createPasswordResetToken', () => {
    it('should create password reset token', async () => {
      mockPrismaService.passwordResetToken.create.mockResolvedValue({ id: '1' });

      const token = await service.createPasswordResetToken('user-123');

      expect(token).toBeDefined();
      expect(mockPrismaService.passwordResetToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-123',
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      });
    });
  });

  describe('verifyPasswordResetToken', () => {
    it('should verify valid password reset token', async () => {
      const mockRecord = {
        id: '1',
        userId: 'user-123',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 3600000),
      };
      mockPrismaService.passwordResetToken.findUnique.mockResolvedValue(mockRecord);
      mockPrismaService.passwordResetToken.update.mockResolvedValue(mockRecord);

      const userId = await service.verifyPasswordResetToken('valid-token');

      expect(userId).toBe('user-123');
    });

    it('should return null for invalid password reset token', async () => {
      mockPrismaService.passwordResetToken.findUnique.mockResolvedValue(null);

      const userId = await service.verifyPasswordResetToken('invalid-token');

      expect(userId).toBeNull();
    });
  });

  describe('invalidateEmailVerificationCodes', () => {
    it('should invalidate all pending verification codes', async () => {
      mockPrismaService.emailVerificationToken.updateMany.mockResolvedValue({ count: 1 });

      await service.invalidateEmailVerificationCodes('user-123');

      expect(mockPrismaService.emailVerificationToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: 'user-123',
            consumedAt: null,
          },
          data: { consumedAt: expect.any(Date) },
        }),
      );
    });
  });

  describe('invalidatePasswordResetTokens', () => {
    it('should invalidate all pending password reset tokens', async () => {
      mockPrismaService.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });

      await service.invalidatePasswordResetTokens('user-123');

      expect(mockPrismaService.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: 'user-123',
            consumedAt: null,
          },
          data: { consumedAt: expect.any(Date) },
        }),
      );
    });
  });
});
