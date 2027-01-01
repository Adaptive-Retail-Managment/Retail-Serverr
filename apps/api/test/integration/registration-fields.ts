import { createHash, randomInt } from 'node:crypto';

export function registrationFields(email: string, name: string) {
  const nameParts = name.trim().split(/\s+/);
  const firstName = nameParts.shift() || 'Test';

  return {
    email,
    phone: `+1${randomInt(0, 10_000_000_000_000).toString().padStart(13, '0')}`,
    firstName,
    lastName: nameParts.join(' ') || 'User',
  };
}

export function registrationClientIp(email: string): string {
  const hash = createHash('sha256').update(email).digest('hex');
  const groups = Array.from({ length: 6 }, (_, index) => hash.slice(index * 4, index * 4 + 4));
  return `2001:db8:${groups.join(':')}`;
}
