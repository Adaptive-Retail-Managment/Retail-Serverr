import { randomUUID } from 'node:crypto';

export function registrationFields(email: string, name: string) {
  const nameParts = name.trim().split(/\s+/);
  const firstName = nameParts.shift() || 'Test';

  return {
    email,
    phone: `+1${randomUUID().replaceAll('-', '').slice(0, 14)}`,
    firstName,
    lastName: nameParts.join(' ') || 'User',
  };
}
