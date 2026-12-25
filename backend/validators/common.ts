export class HttpError extends Error {
  statusCode: number;
  details?: unknown;

  constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function requireString(value: unknown, fieldName: string, maxLen = 255): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, `${fieldName} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new HttpError(400, `${fieldName} must be at most ${maxLen} characters.`);
  }
  return trimmed;
}

export function optionalString(value: unknown, maxLen = 2000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return String(value).trim().slice(0, maxLen) || null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export function requireEmail(value: unknown, fieldName = 'Email'): string {
  const str = requireString(value, fieldName, 160).toLowerCase();
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!re.test(str)) {
    throw new HttpError(400, `Invalid ${fieldName.toLowerCase()} format.`);
  }
  return str;
}

export function requirePositiveNumber(value: unknown, fieldName: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new HttpError(400, `${fieldName} must be greater than zero.`);
  }
  return num;
}

export function requireNonNegativeNumber(value: unknown, fieldName: string, defaultValue = 0): number {
  if (value === undefined || value === null || value === '') return defaultValue;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new HttpError(400, `${fieldName} must be zero or greater.`);
  }
  return num;
}

export function requirePositiveInt(value: unknown, fieldName: string): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new HttpError(400, `${fieldName} must be a valid positive integer.`);
  }
  return num;
}

export function requireEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fieldName: string,
  fallback?: T
): T {
  if ((value === undefined || value === null || value === '') && fallback !== undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new HttpError(400, `Invalid ${fieldName}. Allowed values: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function requireDateString(value: unknown, fieldName: string, fallback?: string): string {
  if ((value === undefined || value === null || value === '') && fallback) {
    return fallback;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new HttpError(400, `${fieldName} must be in YYYY-MM-DD format.`);
  }
  return value.trim();
}
