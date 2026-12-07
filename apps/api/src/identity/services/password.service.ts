import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(private readonly config: ConfigService) {}

  private get pepper(): string {
    return this.config.get<string>('PASSWORD_PEPPER', '');
  }

  /**
   * Hash a password using argon2id with pepper
   */
  async hash(password: string): Promise<string> {
    try {
      return await argon2.hash(password + this.pepper, {
        type: argon2.argon2id,
        memoryCost: 65536, // 64 MB
        timeCost: 3, // iterations
        parallelism: 4,
      });
    } catch (error) {
      this.logger.error('Failed to hash password', error);
      throw new Error('Password hashing failed');
    }
  }

  /**
   * Verify a password against a hash
   */
  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password + this.pepper);
    } catch (error) {
      this.logger.error('Failed to verify password', error);
      return false;
    }
  }
}
