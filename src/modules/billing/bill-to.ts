import { BadRequestException } from '@nestjs/common';

/** A lease's invoice addressee, when it differs from the tenant's own name. */
export interface BillTo {
  name?: string;
  vatNumber?: string;
  address?: string;
}

/** Above this (VAT inclusive), a tax invoice must name and address the recipient. */
export const FULL_TAX_INVOICE_OVER = 5000;

const clean = (v: unknown, max: number, multiline = false): string => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n');
  const out = multiline
    ? s.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, 6).join('\n')
    : s.trim().replace(/\s+/g, ' ');
  return out.slice(0, max);
};

/** Validate and tidy what staff typed. Everything blank → null ("bill the tenant as is"). */
export function normaliseBillTo(input: unknown): BillTo | null {
  const b = (input ?? {}) as Record<string, unknown>;
  const name = clean(b.name, 200);
  const vatNumber = String(b.vatNumber ?? '').replace(/\s+/g, '');
  const address = clean(b.address, 400, true);
  if (vatNumber && !/^4\d{9}$/.test(vatNumber)) {
    throw new BadRequestException('A South African VAT number is 10 digits starting with 4.');
  }
  const out: BillTo = { ...(name ? { name } : {}), ...(vatNumber ? { vatNumber } : {}), ...(address ? { address } : {}) };
  return Object.keys(out).length ? out : null;
}

/** Read back a stored value (jsonb may arrive as a string). Never throws. */
export function readBillTo(raw: unknown): BillTo | null {
  const v = typeof raw === 'string' ? safeJson(raw) : raw;
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const out: BillTo = {};
  if (typeof o.name === 'string' && o.name) out.name = o.name;
  if (typeof o.vatNumber === 'string' && o.vatNumber) out.vatNumber = o.vatNumber;
  if (typeof o.address === 'string' && o.address) out.address = o.address;
  return Object.keys(out).length ? out : null;
}

function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
