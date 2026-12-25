import fs from 'fs';
import path from 'path';
import { env } from './env.ts';

export const STORAGE_CATEGORIES = [
  'uploads',
  'invoices',
  'receipts',
  'customer-files',
  'product-images',
  'backups',
] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

export function ensureStorageDirectories(): void {
  if (!fs.existsSync(env.storageDir)) {
    fs.mkdirSync(env.storageDir, { recursive: true });
  }
  for (const dir of STORAGE_CATEGORIES) {
    const full = path.join(env.storageDir, dir);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(full, { recursive: true });
    }
  }
}

export function resolveSafeStoragePath(category: StorageCategory, filename: string): string {
  const categoryDir = path.resolve(env.storageDir, category);
  const safeName = path.basename(filename);
  const target = path.resolve(categoryDir, safeName);
  if (!target.startsWith(categoryDir + path.sep)) {
    throw new Error('Invalid storage path boundary');
  }
  return target;
}

export function resolveSafeRelativeStoragePath(relativePath: string): string {
  const baseDir = path.resolve(env.storageDir);
  const cleaned = relativePath.replace(/^[/\\]+/, '');
  const target = path.resolve(baseDir, cleaned);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('Path traversal attempt blocked');
  }
  return target;
}
