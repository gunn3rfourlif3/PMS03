import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who an invoice is legally addressed to, when that is not just the tenant's
 * name: a company tenant's registered name, address and VAT number.
 *
 * SARS: a full tax invoice over R5,000 must carry the recipient's name and
 * address, and their VAT number if they are registered. Kept on the lease
 * (`leases.bill_to`) and COPIED onto each invoice at issue (`invoices.bill_to`),
 * so a tax invoice reprints exactly as issued even if the lease is edited.
 * Both are {name?, vatNumber?, address?}; null means "the tenant, as is".
 */
export class BillTo1720000063000 implements MigrationInterface {
  name = 'BillTo1720000063000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "leases" ADD COLUMN IF NOT EXISTS "bill_to" jsonb;`);
    await q.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "bill_to" jsonb;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "bill_to";`);
    await q.query(`ALTER TABLE "leases" DROP COLUMN IF EXISTS "bill_to";`);
  }
}
