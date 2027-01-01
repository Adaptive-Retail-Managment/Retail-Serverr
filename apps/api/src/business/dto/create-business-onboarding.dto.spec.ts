import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBusinessOnboardingDto } from './create-business-onboarding.dto';

const validPayload: Record<string, unknown> = {
  name: 'My Grocery Store',
  slug: 'my-grocery-store',
  type: 'GROCERY',
  ownerEmail: 'owner@example.com',
  ownerFullName: 'John Doe',
  ownerPassword: 'SecurePassword123!',
  ownerPhone: '+251911234567',
  defaultBranchName: 'Head Office',
  defaultBranchCode: 'HO01',
  planCode: 'growth',
  billingCycle: 'MONTHLY',
};

function dtoWith(overrides: Record<string, unknown>) {
  return plainToInstance(CreateBusinessOnboardingDto, { ...validPayload, ...overrides });
}

describe('CreateBusinessOnboardingDto validation', () => {
  it('accepts a fully valid payload with phone and optional idempotency key', async () => {
    const errors = await validate(dtoWith({}));
    expect(errors).toHaveLength(0);
  });

  it('accepts a valid payload with an idempotency key', async () => {
    const errors = await validate(dtoWith({ idempotencyKey: 'reg-3f8a1c9e-77b2' }));
    expect(errors).toHaveLength(0);
  });

  it('requires ownerPhone', async () => {
    const errors = await validate(dtoWith({ ownerPhone: undefined }));
    expect(errors.map((e) => e.property)).toContain('ownerPhone');
  });

  it('rejects a phone number over 15 characters', async () => {
    const errors = await validate(dtoWith({ ownerPhone: '+2519112345678901' })); // 16 digits
    expect(errors.map((e) => e.property)).toContain('ownerPhone');
  });

  it('rejects malformed owner phones', async () => {
    const errors = await validate(dtoWith({ ownerPhone: 'not-a-phone' }));
    expect(errors.map((e) => e.property)).toContain('ownerPhone');
  });

  it('requires ownerFullName (ownerFirstName/ownerLastName are not accepted)', async () => {
    const missing = await validate(dtoWith({ ownerFullName: undefined }));
    expect(missing.map((e) => e.property)).toContain('ownerFullName');

    const legacy = await validate(
      dtoWith({ ownerFullName: undefined, ownerFirstName: 'John', ownerLastName: 'Doe' }),
    );
    expect(legacy.map((e) => e.property)).toContain('ownerFullName');
  });

  it('normalizes whitespace in ownerFullName before length checks', async () => {
    const errors = await validate(dtoWith({ ownerFullName: '  John   Doe  ' }));
    expect(errors).toHaveLength(0);
  });

  it('rejects passwords without a special character', async () => {
    const errors = await validate(dtoWith({ ownerPassword: 'SecurePassword123' }));
    expect(errors.map((e) => e.property)).toContain('ownerPassword');
  });

  it('rejects passwords over the 128-character maximum', async () => {
    const tooLong = `Ab1!${'a'.repeat(130)}`;
    const errors = await validate(dtoWith({ ownerPassword: tooLong }));
    expect(errors.map((e) => e.property)).toContain('ownerPassword');
  });

  it('rejects passwords below the 8-character minimum', async () => {
    const errors = await validate(dtoWith({ ownerPassword: 'Ab1!' }));
    expect(errors.map((e) => e.property)).toContain('ownerPassword');
  });

  it('rejects malformed idempotency keys', async () => {
    const badCharset = await validate(dtoWith({ idempotencyKey: 'reg 3f8a/1c9e' }));
    expect(badCharset.map((e) => e.property)).toContain('idempotencyKey');

    const tooShort = await validate(dtoWith({ idempotencyKey: 'short' }));
    expect(tooShort.map((e) => e.property)).toContain('idempotencyKey');
  });

  it('rejects an invalid email address', async () => {
    const noAt = await validate(dtoWith({ ownerEmail: 'notanemail' }));
    expect(noAt.map((e) => e.property)).toContain('ownerEmail');

    const noDomain = await validate(dtoWith({ ownerEmail: 'test@' }));
    expect(noDomain.map((e) => e.property)).toContain('ownerEmail');
  });
});
