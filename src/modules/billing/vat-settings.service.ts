import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { vatApplies } from './invoice-calc';

/** Stored at vendors.config.invoicing. Absent means every option off. */
export interface InvoicingSettings {
  /** Add the unit's unbilled submeter readings to each rent invoice, at cost. */
  billUtilities: boolean;
}

/**
 * Stored at vendors.config.banking: the account tenants pay into, printed on
 * every invoice under "How to pay". Absent = not set; the invoice then tells
 * the tenant to contact the agency.
 */
export interface BankingSettings {
  bank: string;
  accountHolder: string;
  accountNumber: string;
  branchCode: string;
  accountType?: string;
  /** Who last changed it and when — shown in Settings, because a changed account is where payment fraud starts. */
  updatedAt?: string;
  updatedBy?: string;
}

/** Stored at vendors.config.vat. Absent means not registered. */
export interface VatSettings {
  registered: boolean;
  number?: string;
  /** Registered company name for tax invoices, when it differs from the trading name. */
  legalName?: string;
  /** Address registered with SARS, printed on tax invoices. */
  address?: string;
}

/**
 * The agency's VAT registration, and whether it applies to a given lease.
 * Read and written through the RLS-scoped manager, so an agency only ever sees
 * or changes its own (same pattern as BrandingService.updateSettings).
 */
@Injectable()
export class VatSettingsService {
  constructor(private readonly tenant: TenantContextService) {}

  async get(): Promise<VatSettings> {
    const rows = await this.tenant.getManager().query(
      `SELECT config->'vat' AS vat FROM vendors WHERE id = $1`,
      [this.tenant.vendorId],
    );
    if (rows.length === 0) throw new NotFoundException('Vendor not found');
    return normalise(rows[0].vat);
  }

  async update(body: Partial<VatSettings>): Promise<VatSettings> {
    const current = await this.get();
    const registered = body.registered === undefined ? current.registered : body.registered === true;
    const number = body.number === undefined ? current.number : String(body.number ?? '').replace(/\s+/g, '');
    // SA VAT numbers are 10 digits starting with 4. Checked only when one is
    // given: a registered agency without a number is allowed (they may be
    // mid-registration), but a malformed one would print on tax invoices.
    if (number && !/^4\d{9}$/.test(number)) {
      throw new BadRequestException('A South African VAT number is 10 digits starting with 4.');
    }
    const text = (v: unknown, cur: string | undefined, max: number, multiline = false) => {
      if (v === undefined) return cur;
      const s = String(v ?? '').replace(/\r\n?/g, '\n');
      return (multiline
        ? s.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, 6).join('\n')
        : s.trim().replace(/\s+/g, ' ')).slice(0, max) || undefined;
    };
    const legalName = text(body.legalName, current.legalName, 200);
    const address = text(body.address, current.address, 400, true);
    const next: VatSettings = {
      registered, ...(number ? { number } : {}), ...(legalName ? { legalName } : {}), ...(address ? { address } : {}),
    };
    await this.tenant.getManager().query(
      `UPDATE vendors
          SET config = COALESCE(config, '{}'::jsonb) || jsonb_build_object('vat', $1::jsonb),
              updated_at = now()
        WHERE id = $2`,
      [JSON.stringify(next), this.tenant.vendorId],
    );
    return next;
  }

  async getInvoicing(): Promise<InvoicingSettings> {
    const rows = await this.tenant.getManager().query(
      `SELECT config->'invoicing' AS inv FROM vendors WHERE id = $1`,
      [this.tenant.vendorId],
    );
    if (rows.length === 0) throw new NotFoundException('Vendor not found');
    return normaliseInvoicing(rows[0].inv);
  }

  async updateInvoicing(body: Partial<InvoicingSettings>): Promise<InvoicingSettings> {
    const next: InvoicingSettings = { billUtilities: body.billUtilities === true };
    await this.tenant.getManager().query(
      `UPDATE vendors
          SET config = COALESCE(config, '{}'::jsonb) || jsonb_build_object('invoicing', $1::jsonb),
              updated_at = now()
        WHERE id = $2`,
      [JSON.stringify(next), this.tenant.vendorId],
    );
    return next;
  }

  async getBanking(): Promise<BankingSettings | null> {
    const rows = await this.tenant.getManager().query(
      `SELECT config->'banking' AS banking FROM vendors WHERE id = $1`,
      [this.tenant.vendorId],
    );
    if (rows.length === 0) throw new NotFoundException('Vendor not found');
    return normaliseBanking(rows[0].banking);
  }

  async updateBanking(body: Partial<BankingSettings>): Promise<BankingSettings | null> {
    const checked = checkBanking(body);
    if ('error' in checked) throw new BadRequestException(checked.error);
    const userId = this.tenant.get()?.userId;
    const [who] = userId
      ? await this.tenant.getManager().query(`SELECT COALESCE(name, email) AS who FROM users WHERE id = $1`, [userId])
      : [];
    const next = checked.value
      ? { ...checked.value, updatedAt: new Date().toISOString(), ...(who?.who ? { updatedBy: String(who.who) } : {}) }
      : null;
    if (next) {
      await this.tenant.getManager().query(
        `UPDATE vendors SET config = COALESCE(config, '{}'::jsonb) || jsonb_build_object('banking', $1::jsonb), updated_at = now() WHERE id = $2`,
        [JSON.stringify(next), this.tenant.vendorId],
      );
    } else {
      await this.tenant.getManager().query(
        `UPDATE vendors SET config = COALESCE(config, '{}'::jsonb) - 'banking', updated_at = now() WHERE id = $1`,
        [this.tenant.vendorId],
      );
    }
    return next;
  }

  /**
   * What a rent invoice for this lease must include: whether VAT applies (and
   * the number to print), and whether utilities are billed on it.
   */
  async forLease(leaseId: string): Promise<{ applies: boolean; vatNumber?: string; billUtilities: boolean; unitId?: string }> {
    const rows = await this.tenant.getManager().query(
      `SELECT v.config->'vat' AS vat, v.config->'invoicing' AS inv, l.unit_id AS "unitId", p.attributes AS attributes
         FROM leases l
         JOIN units u ON u.id = l.unit_id
         JOIN properties p ON p.id = u.property_id
         JOIN vendors v ON v.id = l.vendor_id
        WHERE l.id = $1`,
      [leaseId],
    );
    const row = rows[0];
    if (!row) return { applies: false, billUtilities: false };
    const vat = normalise(row.vat);
    const attrs = typeof row.attributes === 'string' ? JSON.parse(row.attributes) : row.attributes;
    const applies = vatApplies(vat, attrs);
    const billUtilities = normaliseInvoicing(row.inv).billUtilities;
    return {
      applies,
      ...(applies && vat.number ? { vatNumber: vat.number } : {}),
      billUtilities,
      unitId: row.unitId,
    };
  }
}

/** A stored banking block, or null when it is missing or incomplete. */
export function normaliseBanking(raw: unknown): BankingSettings | null {
  const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<BankingSettings> | null;
  if (!v || !v.bank || !v.accountHolder || !v.accountNumber || !v.branchCode) return null;
  return {
    bank: String(v.bank), accountHolder: String(v.accountHolder),
    accountNumber: String(v.accountNumber), branchCode: String(v.branchCode),
    ...(v.accountType ? { accountType: String(v.accountType) } : {}),
    ...(v.updatedAt ? { updatedAt: String(v.updatedAt) } : {}),
    ...(v.updatedBy ? { updatedBy: String(v.updatedBy) } : {}),
  };
}

/**
 * Check what an owner typed. Returns the error to show, or the cleaned value.
 * All four required fields empty = clear the details.
 */
export function checkBanking(body: Partial<BankingSettings> | null | undefined): { error: string } | { value: Omit<BankingSettings, 'updatedAt' | 'updatedBy'> | null } {
  const clean = (x: unknown, max: number) => String(x ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const bank = clean(body?.bank, 60);
  const accountHolder = clean(body?.accountHolder, 100);
  const accountType = clean(body?.accountType, 40);
  const accountNumber = String(body?.accountNumber ?? '').replace(/[\s-]/g, '');
  const branchCode = String(body?.branchCode ?? '').replace(/[\s-]/g, '');
  if (!bank && !accountHolder && !accountNumber && !branchCode) return { value: null };
  if (bank.length < 2) return { error: 'Enter the bank.' };
  if (accountHolder.length < 2) return { error: 'Enter the account holder.' };
  if (!/^\d{6,16}$/.test(accountNumber)) return { error: 'An account number is 6 to 16 digits.' };
  if (!/^\d{6}$/.test(branchCode)) return { error: 'A branch code is 6 digits.' };
  return { value: { bank, accountHolder, accountNumber, branchCode, ...(accountType ? { accountType } : {}) } };
}

function normaliseInvoicing(raw: unknown): InvoicingSettings {
  const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<InvoicingSettings> | null;
  return { billUtilities: v?.billUtilities === true };
}

function normalise(raw: unknown): VatSettings {
  const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<VatSettings> | null;
  return {
    registered: v?.registered === true,
    ...(v?.number ? { number: String(v.number) } : {}),
    ...(v?.legalName ? { legalName: String(v.legalName) } : {}),
    ...(v?.address ? { address: String(v.address) } : {}),
  };
}
