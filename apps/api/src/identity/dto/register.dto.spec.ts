import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from './register.dto';

const validPayload: Record<string, unknown> = {
  email: 'owner@example.com',
  phone: '+251911234567',
  firstName: 'John',
  lastName: 'Doe',
  password: 'SecurePassword123!',
};

function dtoWith(overrides: Record<string, unknown>) {
  return plainToInstance(RegisterDto, { ...validPayload, ...overrides });
}

describe('RegisterDto validation', () => {
  it('accepts a fully valid payload', async () => {
    const errors = await validate(dtoWith({}));
    expect(errors).toHaveLength(0);
  });

  it('rejects registration without a phone number', async () => {
    const errors = await validate(dtoWith({ phone: undefined }));
    expect(errors.map((e) => e.property)).toContain('phone');
  });

  it('rejects a too-long phone number', async () => {
    const errors = await validate(dtoWith({ phone: '+2519112345678901' })); // 16 digits
    expect(errors.map((e) => e.property)).toContain('phone');
  });

  it('rejects a malformed phone when one is provided', async () => {
    const errors = await validate(dtoWith({ phone: 'not-a-phone' }));
    expect(errors.map((e) => e.property)).toContain('phone');
  });

  it('rejects passwords without a special character', async () => {
    const errors = await validate(dtoWith({ password: 'SecurePassword123' }));
    expect(errors.map((e) => e.property)).toContain('password');
  });

  it('rejects passwords over the 128-character maximum', async () => {
    const tooLong = `Ab1!${'a'.repeat(130)}`;
    const errors = await validate(dtoWith({ password: tooLong }));
    expect(errors.map((e) => e.property)).toContain('password');
  });
});
