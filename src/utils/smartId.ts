import type {
  ErpState,
  IdDateToken,
  IdFormatKey,
  IdFormatRule,
} from '../types/erp.ts';

export const DEFAULT_ID_FORMATS: Record<IdFormatKey, IdFormatRule> = {
  customer: {
    key: 'customer',
    label: 'Retail Customer ID',
    prefix: 'CUS',
    separator: '-',
    padding: 4,
    nextNumber: 1,
    dateToken: 'NONE',
  },
  retailOrder: {
    key: 'retailOrder',
    label: 'Retail Order Number',
    prefix: 'ORD',
    separator: '-',
    padding: 4,
    nextNumber: 1,
    dateToken: 'NONE',
  },
  corporateOrder: {
    key: 'corporateOrder',
    label: 'Corporate Order / Batch ID',
    prefix: 'CORD',
    separator: '-',
    padding: 4,
    nextNumber: 1,
    dateToken: 'NONE',
  },
  retailInvoice: {
    key: 'retailInvoice',
    label: 'Retail Invoice Number',
    prefix: 'INV',
    separator: '-',
    padding: 4,
    nextNumber: 1,
    dateToken: 'NONE',
  },
  corporateInvoice: {
    key: 'corporateInvoice',
    label: 'Corporate Invoice ID',
    prefix: 'CINV',
    separator: '-',
    padding: 4,
    nextNumber: 1,
    dateToken: 'NONE',
  },
};

export const DEVICE_CODE_STORAGE_KEY = 'rinse_device_code_v1';
export const DEVICE_CODE_LENGTH = 3;
// Unambiguous uppercase alphanumeric characters (excludes 0/O/1/I for printed readability)
const DEVICE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let cachedDeviceCode: string | null = null;

export function isValidDeviceCode(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && /^[A-Z0-9]{3}$/.test(raw.trim().toUpperCase());
}

function generateRandomDeviceCode(): string {
  const bytes = new Uint8Array(DEVICE_CODE_LENGTH);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < DEVICE_CODE_LENGTH; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < DEVICE_CODE_LENGTH; i += 1) {
    code += DEVICE_CODE_ALPHABET[bytes[i] % DEVICE_CODE_ALPHABET.length];
  }
  return code;
}

/**
 * Returns this browser's permanent random 3-character device code, creating and
 * storing it in localStorage on first call. Falls back to an in-memory code if
 * localStorage is unavailable (e.g., restricted environments or Node tests).
 */
export function getOrCreateDeviceCode(
  storage?: Pick<Storage, 'getItem' | 'setItem'>
): string {
  const useDefaultStorage = !storage;
  if (useDefaultStorage && cachedDeviceCode) {
    return cachedDeviceCode;
  }

  let targetStorage = storage;
  if (!targetStorage && typeof window !== 'undefined') {
    try {
      targetStorage = window.localStorage;
    } catch {
      targetStorage = undefined;
    }
  }

  if (targetStorage) {
    try {
      const existing = targetStorage.getItem(DEVICE_CODE_STORAGE_KEY);
      if (isValidDeviceCode(existing)) {
        const normalized = existing.trim().toUpperCase();
        if (useDefaultStorage) cachedDeviceCode = normalized;
        return normalized;
      }
    } catch {
      // ignore storage read errors
    }
  }

  const nextCode = generateRandomDeviceCode();
  if (targetStorage) {
    try {
      targetStorage.setItem(DEVICE_CODE_STORAGE_KEY, nextCode);
    } catch {
      // ignore storage write errors
    }
  }
  if (useDefaultStorage) {
    cachedDeviceCode = nextCode;
  }
  return nextCode;
}

/**
 * Test helper to clear the in-memory cached device code.
 */
export function resetCachedDeviceCodeForTests(): void {
  cachedDeviceCode = null;
}

export function formatDateToken(token: IdDateToken, date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  if (token === 'YYYY') return year;
  if (token === 'YYYY-MM') return `${year}-${month}`;
  if (token === 'YYMM') return `${year.slice(-2)}${month}`;
  return '';
}

/**
 * Formats a Smart ID using the rule and device code.
 * - Pass `deviceCode: ''` explicitly to format a legacy ID without a device code.
 * - Omit `deviceCode` (undefined) to automatically include this browser's permanent 3-char device code.
 */
export function formatSmartId(
  rule: IdFormatRule,
  num: number,
  date = new Date(),
  deviceCode?: string
): string {
  const safePrefix = (rule.prefix || '').trim();
  const sep = rule.separator ?? '-';
  const pad = Math.max(1, Math.min(8, Number(rule.padding) || 4));
  const paddedNum = String(Math.max(1, Math.floor(num))).padStart(pad, '0');
  const datePart = formatDateToken(rule.dateToken || 'NONE', date);
  const rawDev = deviceCode === undefined ? getOrCreateDeviceCode() : deviceCode.trim().toUpperCase();
  const devPart = isValidDeviceCode(rawDev) ? rawDev : '';

  const segments: string[] = [];
  if (safePrefix) segments.push(safePrefix);
  if (devPart) segments.push(devPart);
  if (datePart) segments.push(datePart);
  segments.push(paddedNum);

  return segments.join(sep);
}

/**
 * Formats a non-rule sequential record ID with the browser's permanent 3-char device code
 * (e.g., `JE-K7Q-1001`, `CMOV-K7Q-101`, `FINE-K7Q-101-482`).
 */
export function formatSequentialDeviceId(
  prefix: string,
  num: number,
  pad = 0,
  suffix?: string,
  deviceCode?: string
): string {
  const cleanPrefix = (prefix || '').trim().replace(/-+$/, '');
  const rawDev = deviceCode === undefined ? getOrCreateDeviceCode() : deviceCode.trim().toUpperCase();
  const devPart = isValidDeviceCode(rawDev) ? rawDev : '';
  const safeNum = Math.max(1, Math.floor(num));
  const numPart = pad > 0 ? String(safeNum).padStart(pad, '0') : String(safeNum);
  const segments = [cleanPrefix];
  if (devPart) segments.push(devPart);
  segments.push(numPart);
  if (suffix !== undefined && suffix !== '') {
    segments.push(String(suffix));
  }
  return segments.filter(Boolean).join('-');
}

export interface ParsedSmartId {
  matches: boolean;
  format: 'device' | 'legacy' | 'unknown';
  prefix: string;
  deviceCode?: string;
  datePart?: string;
  number?: number;
}

function escapeIdRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parses a Smart ID in either the new device-coded format (e.g. `ORD-K7Q-0001`,
 * `ORD-K7Q-2026-12-0001`, `INV/K7Q/0001`, `ORDK7Q0001`) or legacy format
 * (e.g. `ORD-0001`, `ORD-2026-12-0001`, `INV/0001`, `0001`).
 */
export function parseSmartId(
  rawId: string,
  rule: IdFormatRule,
  date = new Date()
): ParsedSmartId {
  const cleanId = (rawId || '').trim();
  if (!cleanId) {
    return { matches: false, format: 'unknown', prefix: '' };
  }

  const safePrefix = (rule.prefix || '').trim();
  const sep = rule.separator ?? '-';
  const datePart = formatDateToken(rule.dateToken || 'NONE', date);
  const escSep = escapeIdRegex(sep);
  const escPrefix = safePrefix ? escapeIdRegex(safePrefix) : '';
  const escDate = datePart ? escapeIdRegex(datePart) : '';

  // Try matching device-coded format FIRST (e.g. ORD-K7Q-0001 or ORD-K7Q-2026-12-0001)
  const devPrefixParts: string[] = [];
  if (escPrefix) devPrefixParts.push(escPrefix);
  devPrefixParts.push('([A-Z0-9]{3})');
  if (escDate) devPrefixParts.push(escDate);
  const devRegex = new RegExp(`^${devPrefixParts.join(escSep)}${escSep}(\\d+)$`, 'i');
  const devMatch = devRegex.exec(cleanId);
  if (devMatch) {
    return {
      matches: true,
      format: 'device',
      prefix: safePrefix,
      deviceCode: devMatch[1].toUpperCase(),
      ...(datePart ? { datePart } : {}),
      number: Number.parseInt(devMatch[2], 10),
    };
  }

  // Fallback: match device-coded format with optional different/omitted date token (e.g. old month or NONE)
  if (escPrefix && sep !== '') {
    const flexDevRegex = new RegExp(
      `^${escPrefix}${escSep}([A-Z0-9]{3})(?:${escSep}(\\d{4}(?:-\\d{2})?|\\d{4}))?${escSep}(\\d+)$`,
      'i'
    );
    const flexDevMatch = flexDevRegex.exec(cleanId);
    if (flexDevMatch) {
      return {
        matches: true,
        format: 'device',
        prefix: safePrefix,
        deviceCode: flexDevMatch[1].toUpperCase(),
        ...(flexDevMatch[2] ? { datePart: flexDevMatch[2] } : {}),
        number: Number.parseInt(flexDevMatch[3], 10),
      };
    }
  }

  // Try matching legacy format (e.g. ORD-0001 or ORD-2026-12-0001 or 0001)
  const legacyParts: string[] = [];
  if (escPrefix) legacyParts.push(escPrefix);
  if (escDate) legacyParts.push(escDate);
  const legacyRegex =
    legacyParts.length > 0
      ? new RegExp(`^${legacyParts.join(escSep)}${escSep}(\\d+)$`, 'i')
      : /^(\d+)$/;
  const legacyMatch = legacyRegex.exec(cleanId);
  if (legacyMatch) {
    return {
      matches: true,
      format: 'legacy',
      prefix: safePrefix,
      ...(datePart ? { datePart } : {}),
      number: Number.parseInt(legacyMatch[1], 10),
    };
  }

  // Fallback: match legacy format with any standard date token (YYYY, YYYY-MM, YYMM)
  if (escPrefix && sep !== '') {
    const flexLegacyRegex = new RegExp(
      `^${escPrefix}${escSep}(?:(\\d{4}(?:-\\d{2})?)${escSep})?(\\d+)$`,
      'i'
    );
    const flexLegacyMatch = flexLegacyRegex.exec(cleanId);
    if (flexLegacyMatch) {
      return {
        matches: true,
        format: 'legacy',
        prefix: safePrefix,
        ...(flexLegacyMatch[1] ? { datePart: flexLegacyMatch[1] } : {}),
        number: Number.parseInt(flexLegacyMatch[2], 10),
      };
    }
  }

  return { matches: false, format: 'unknown', prefix: safePrefix };
}

export function getExistingIdsForType(state: ErpState, key: IdFormatKey): Set<string> {
  const set = new Set<string>();
  if (key === 'customer') {
    state.customers.forEach((c) => set.add(c.id.toLowerCase()));
    state.corporateCustomers.forEach((c) => set.add(c.id.toLowerCase()));
  } else if (key === 'retailOrder' || key === 'corporateOrder') {
    state.orders.forEach((o) => set.add(o.id.toLowerCase()));
    state.corporateMovements.forEach((m) => {
      if (m.orderId) set.add(m.orderId.toLowerCase());
    });
  } else if (key === 'retailInvoice' || key === 'corporateInvoice') {
    state.invoices.forEach((inv) => set.add(inv.id.toLowerCase()));
  }
  return set;
}

export function generateNextSmartId(
  state: ErpState,
  key: IdFormatKey,
  date = new Date(),
  deviceCode?: string
): { id: string; usedNumber: number; nextCounter: number } {
  const rule = state.idFormats?.[key] || DEFAULT_ID_FORMATS[key];
  const existing = getExistingIdsForType(state, key);
  let num = Math.max(1, Math.floor(rule.nextNumber || 1));
  let candidate = formatSmartId(rule, num, date, deviceCode);
  let guard = 0;
  while (existing.has(candidate.toLowerCase()) && guard < 10000) {
    num += 1;
    candidate = formatSmartId(rule, num, date, deviceCode);
    guard += 1;
  }
  return {
    id: candidate,
    usedNumber: num,
    nextCounter: num + 1,
  };
}

export interface CustomIdValidationResult {
  valid: boolean;
  cleanId: string;
  error?: string;
  matchedHigherNumber?: number;
}

export function validateCustomSmartId(
  rawInput: string,
  existingIds: Set<string>,
  rule: IdFormatRule,
  date = new Date()
): CustomIdValidationResult {
  const cleanId = rawInput.trim();
  if (!cleanId) {
    return { valid: false, cleanId, error: 'ID cannot be empty.' };
  }
  if (cleanId.length > 30) {
    return {
      valid: false,
      cleanId,
      error: 'ID must be at most 30 characters.',
    };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_/]*$/.test(cleanId)) {
    return {
      valid: false,
      cleanId,
      error: 'Use only letters, numbers, "-", "_", or "/" (no spaces or special symbols).',
    };
  }
  if (existingIds.has(cleanId.toLowerCase())) {
    return {
      valid: false,
      cleanId,
      error: `Duplicate ID: "${cleanId}" is already in use.`,
    };
  }

  // Detect if the custom ID matches either the new device-coded format OR legacy format with a higher number
  const parsed = parseSmartId(cleanId, rule, date);
  let matchedHigherNumber: number | undefined;
  if (parsed.matches && typeof parsed.number === 'number' && parsed.number >= rule.nextNumber) {
    matchedHigherNumber = parsed.number;
  }

  return { valid: true, cleanId, matchedHigherNumber };
}
