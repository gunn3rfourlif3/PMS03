import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Receipts: proof given to a payer that money was received.
 *
 * Two ways in. From a recorded payment (at the moment it is recorded, or later
 * from the list of payments still without one) — then `payment_id` is set and
 * unique, so a payment can never be receipted twice. Or by hand, for money the
 * system has no payment for (a deposit paid in cash, an outside customer) —
 * then `payment_id` is null. A manual receipt is a document only: it posts
 * nothing to the ledger and settles no invoice.
 *
 * Numbers `<PREFIX>-R-<YEAR>-<000001>`, gapless per agency and year, like
 * invoices and quotes.
 */
export class Receipts1720000062000 implements MigrationInterface {
  name = 'Receipts1720000062000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "receipts" (
        "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "vendor_id"     uuid NOT NULL,
        "number"        text NOT NULL,
        "payment_id"    uuid REFERENCES "payments"("id"),
        "lease_id"      uuid,
        "tenant_id"     uuid,
        "received_from" text NOT NULL,
        "amount"        numeric NOT NULL CHECK ("amount" > 0),
        "method"        text NOT NULL DEFAULT 'eft' CHECK ("method" IN ('cash', 'eft', 'card', 'other')),
        "received_on"   date NOT NULL,
        "reference"     text,
        "description"   text,
        "emailed_at"    timestamptz,
        "created_by"    uuid,
        "created_at"    timestamptz NOT NULL DEFAULT now()
      );`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_receipts_vendor_number" ON "receipts" ("vendor_id", "number");`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_receipts_payment" ON "receipts" ("payment_id") WHERE "payment_id" IS NOT NULL;`);
    await q.query(`CREATE INDEX IF NOT EXISTS "ix_receipts_vendor_created" ON "receipts" ("vendor_id", "created_at" DESC);`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "receipt_counters" (
        "vendor_id"  uuid NOT NULL,
        "year"       int  NOT NULL,
        "last"       int  NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("vendor_id", "year")
      );`);

    for (const t of ['receipts', 'receipt_counters']) {
      await q.query(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
      await q.query(`ALTER TABLE "${t}" FORCE ROW LEVEL SECURITY;`);
      await q.query(`DROP POLICY IF EXISTS "${t}_tenant_isolation" ON "${t}";`);
      await q.query(`
        CREATE POLICY "${t}_tenant_isolation" ON "${t}"
        USING ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid)
        WITH CHECK ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid);`);
    }
    // No DELETE: a receipt, once given, stays on record.
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        GRANT SELECT, INSERT, UPDATE ON receipts, receipt_counters TO pms_app;
      END IF;
    END $$;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "receipt_counters";`);
    await q.query(`DROP TABLE IF EXISTS "receipts";`);
  }
}
