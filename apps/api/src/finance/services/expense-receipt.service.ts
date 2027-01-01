import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { extname, join, normalize, resolve, sep } from 'path';

/**
 * Expense receipt files (images + PDF). Files live on local disk under
 * UPLOAD_DIR (default ./uploads) in per-expense directories; the database
 * stores only the generated storage key — never a client-supplied path.
 * Downloads are served through the authenticated expenses endpoints, so
 * files are never exposed via static hosting.
 */

export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;

const RECEIPT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const RECEIPT_MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

export interface StoredReceipt {
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
}

@Injectable()
export class ExpenseReceiptService {
  private readonly rootDir: string;

  constructor(config: ConfigService) {
    this.rootDir = resolve(config.get<string>('UPLOAD_DIR') ?? join(process.cwd(), 'uploads'));
  }

  /** Validate type/size, persist the file and return its storage metadata. */
  async save(
    businessId: string,
    expenseId: string,
    file: { originalname?: string; mimetype?: string; buffer?: Buffer } | undefined,
  ): Promise<StoredReceipt> {
    const mime = file?.mimetype ?? '';
    const ext = RECEIPT_TYPES[mime];
    const buffer = file?.buffer;
    if (!ext || !buffer?.length) {
      throw new BadRequestException(
        'Receipt must be a JPEG, PNG, WebP image or PDF file (field "file")',
      );
    }
    if (buffer.length > RECEIPT_MAX_BYTES) {
      throw new BadRequestException('Receipt file is too large (max 5 MB)');
    }
    // Guard against mislabeled content: the declared extension must match
    // the declared MIME type.
    const declaredExt = extname(file?.originalname ?? '').toLowerCase();
    if (declaredExt && RECEIPT_MIME_BY_EXT[declaredExt] !== mime) {
      throw new BadRequestException('File extension does not match its content type');
    }

    const key = `${businessId}/${expenseId}/${randomUUID()}.${ext}`;
    const abs = this.resolveKey(key);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, buffer);

    const safeName = (file?.originalname ?? `receipt.${ext}`).replace(/[^\w.\- ()]/g, '_');
    return {
      key,
      fileName: safeName.slice(0, 300),
      mimeType: mime,
      size: buffer.length,
    };
  }

  async read(key: string): Promise<{ data: Buffer; mimeType: string }> {
    const abs = this.resolveKey(key);
    try {
      const data = await readFile(abs);
      const mimeType =
        RECEIPT_MIME_BY_EXT[extname(abs).toLowerCase()] ?? 'application/octet-stream';
      return { data, mimeType };
    } catch {
      throw new NotFoundException('Receipt file not found');
    }
  }

  async remove(key: string | null | undefined): Promise<void> {
    if (!key) return;
    await rm(this.resolveKey(key), { force: true }).catch(() => undefined);
  }

  /** Resolve a stored key inside the upload root; rejects traversal. */
  private resolveKey(key: string): string {
    const abs = resolve(join(this.rootDir, normalize(key)));
    if (abs !== this.rootDir && !abs.startsWith(this.rootDir + sep)) {
      throw new BadRequestException('Invalid receipt reference');
    }
    return abs;
  }

  /** Content hash for tests/diagnostics — never logged with file contents. */
  static checksum(data: Buffer): string {
    return createHash('sha256').update(data).digest('hex');
  }
}
