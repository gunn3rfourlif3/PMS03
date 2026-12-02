import { Entity, Column, Index } from 'typeorm';
import { ImmutableTenantEntity } from '@common/base.entity';

export type InvoiceStatus =
  | 'draft' | 'issued' | 'partly_paid' | 'paid' | 'overdue' | 'void';

export type InvoiceKind = 'monthly' | 'once_off';

export interface InvoiceLineItem {
  kind: 'rent' | 'utility' | 'levy' | 'late_fee' | 'tax' | 'opening' | 'charge';
  description: string;
  amount: number;
  /** Once-off lines only: VAT was charged on this line (the tax line sums them). */
  vatable?: boolean;
  /** Once-off and quote lines: quantity × rate = amount (net, before VAT). */
  quantity?: number;
  rate?: number;
  /** Percentage off quantity × rate; `amount` is already net of it. */
  discountPct?: number;
  /** 'standard' | 'zero' | 'exempt' | 'none' — see invoice-calc.ts VatType. */
  vatType?: string;
  /** From the agency's item list, when the line was picked from it. */
  itemCode?: string;
  /** A meter reading captured on the document (invoice-calc.ts LineReading). */
  reading?: { meterId: string; readingDate: string; reading?: number | null; tariffRate?: number | null; cost?: number | null; estimated?: boolean; previous?: { readingDate: string; reading: number } | null };
  /**
   * On a tax line only: the agency's VAT number at the moment of issue. Stored
   * on the invoice, not looked up when it is shown — a tax invoice states the
   * details it was issued under, and a later change of number must not
   * rewrite invoices already sent.
   */
  vatNumber?: string;
}

/**
 * Rent/charges invoice. Append-only: status changes are tracked via ledger
 * postings + payment allocation, and a void is a reversing entry, not an edit.
 */
@Entity('invoices')
@Index(['vendorId', 'leaseId', 'period'], { unique: true, where: `"kind" = 'monthly'` })
export class Invoice extends ImmutableTenantEntity {
  /** `MM-2026-000412`: sequential per agency per year (invoice-number.ts). */
  @Column({ type: 'text', nullable: true }) number?: string;
  /** Addressee copied from the lease at issue: company name, address, VAT no. (bill-to.ts). */
  @Column('jsonb', { name: 'bill_to', nullable: true }) billTo?: Record<string, string> | null;
  /** 'monthly' = the bill run's rent invoice (one per lease per period); 'once_off' = issued by staff. */
  @Column({ type: 'text', default: 'monthly' }) kind: InvoiceKind;
  @Column('uuid', { name: 'lease_id' }) leaseId: string;
  @Column('uuid', { name: 'tenant_id', nullable: true }) tenantId?: string;
  @Column() period: string;                 // 'YYYY-MM'
  @Column({ name: 'due_date', type: 'date' }) dueDate: string;
  @Index() @Column({ type: 'text', default: 'issued' }) status: InvoiceStatus;
  @Column('numeric') total: number;
  @Column('jsonb', { name: 'line_items', default: [] }) lineItems: InvoiceLineItem[];
  @Column('uuid', { name: 'ledger_txn_id', nullable: true }) ledgerTxnId?: string;
  @Column({ name: 'late_fee_applied', default: false }) lateFeeApplied: boolean;
}
