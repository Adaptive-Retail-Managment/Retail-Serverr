import { JwtStrategy } from './jwt.strategy';
import type { ConfigService } from '@nestjs/config';

function mockConfig(secret = 'test-secret-at-least-32-chars-long'): ConfigService {
  return {
    getOrThrow: jest.fn().mockReturnValue(secret),
  } as unknown as ConfigService;
}

describe('JwtStrategy.validate', () => {
  it('returns userId from payload', async () => {
    const strategy = new JwtStrategy(mockConfig());
    const result = await strategy.validate({ userId: 'user-123' });
    expect(result).toEqual({ userId: 'user-123' });
  });

  it('contains only userId — no business or role claims added', async () => {
    const strategy = new JwtStrategy(mockConfig());
    const result = await strategy.validate({ userId: 'user-abc' });
    expect(Object.keys(result)).toEqual(['userId']);
  });
});
