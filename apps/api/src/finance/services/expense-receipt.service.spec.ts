import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, sep } from 'path';
import type { ConfigService } from '@nestjs/config';
import { ExpenseReceiptService, RECEIPT_MAX_BYTES } from './expense-receipt.service';

function makeService(dir: string) {
  const config = { get: (key: string) => (key === 'UPLOAD_DIR' ? dir : undefined) };
  return new ExpenseReceiptService(config as unknown as ConfigService);
}

const png = (name = 'receipt.png', size = 32) => ({
  originalname: name,
  mimetype: 'image/png',
  buffer: Buffer.alloc(size, 1),
});

describe('ExpenseReceiptService', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'receipts-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores a valid receipt and reads it back', async () => {
    const svc = makeService(dir);
    const stored = await svc.save('biz-1', 'exp-1', png());
    expect(stored.key).toMatch(/^biz-1\/exp-1\/.+\.png$/);
    expect(stored.fileName).toBe('receipt.png');
    expect(stored.mimeType).toBe('image/png');
    expect(stored.size).toBe(32);

    const { data, mimeType } = await svc.read(stored.key);
    expect(mimeType).toBe('image/png');
    expect(data.length).toBe(32);
  });

  it('rejects unsupported content types', async () => {
    const svc = makeService(dir);
    await expect(
      svc.save('biz-1', 'exp-1', {
        originalname: 'a.txt',
        mimetype: 'text/plain',
        buffer: Buffer.alloc(4),
      }),
    ).rejects.toThrow(/JPEG, PNG, WebP/);
  });

  it('rejects files over 5 MB', async () => {
    const svc = makeService(dir);
    await expect(
      svc.save('biz-1', 'exp-1', {
        originalname: 'big.png',
        mimetype: 'image/png',
        buffer: Buffer.alloc(RECEIPT_MAX_BYTES + 1),
      }),
    ).rejects.toThrow(/too large/);
  });

  it('rejects extension/content-type mismatches', async () => {
    const svc = makeService(dir);
    await expect(
      svc.save('biz-1', 'exp-1', {
        originalname: 'evil.pdf',
        mimetype: 'image/png',
        buffer: Buffer.alloc(4),
      }),
    ).rejects.toThrow(/does not match/);
  });

  it('rejects path traversal in stored keys', async () => {
    const svc = makeService(dir);
    const traversal = ['..', '..', 'outside'].join(sep);
    await expect(svc.read(traversal)).rejects.toThrow(/Invalid receipt/);
    await expect(svc.remove(traversal)).rejects.toThrow(/Invalid receipt/);
  });

  it('writes files inside the configured upload root only', async () => {
    const svc = makeService(dir);
    const stored = await svc.save('biz-1', 'exp-1', png('nested/dir/receipt.png'));
    const onDisk = await readFile(join(dir, stored.key));
    expect(onDisk.length).toBe(32);
    expect(stored.fileName).not.toContain('/');
  });
});
