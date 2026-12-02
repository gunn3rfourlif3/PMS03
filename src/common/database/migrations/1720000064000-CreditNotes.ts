import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Credit notes, and when an invoice was first delivered.
 *
 * A tax invoice is never edited or deleted once issued; a wrong one is
 * reduced or cancelled by a credit note that names it. Numbers
 * `<PREFIX>-CN-<YEAR>-<000001>`, gapless per agency and year. The credited
 * amount counts against the invoice's outstanding balance everywhere
 * (common/database/invoice-outstanding.ts).
 *
 * `invoices.delivered_at` is the first time the invoice left the system (email
 * or the first print/download). Every later document says "Copy tax invoice",
 * so a reprint cannot pass as a second original.
 */
export class CreditNotes1720000064000 implements MigrationInterface {
  name = 'CreditNotes1720000064000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "credit_notes" (
        "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "vendor_id"     uuid NOT NULL,
        "number"        text NOT NULL,
        "invoice_id"    uuid NOT NULL REFERENCES "invoices"("id"),
        "lease_id"      uuid,
        "tenant_id"     uuid,
        "reason"        text NOT NULL,
        "subtotal"      numeric NOT NULL,
        "tax"           numeric NOT NULL DEFAULT 0,
        "total"         numeric NOT NULL CHECK ("total" > 0),
        "bill_to"       jsonb,
        "ledger_txn_id" uuid,
        "delivered_at"  timestamptz,
        "created_by"    uuid,
        "created_at"    timestamptz NOT NULL DEFAULT now()
      );`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_credit_notes_vendor_number" ON "credit_notes" ("vendor_id", "number");`);
    await q.query(`CREATE INDEX IF NOT EXISTS "ix_credit_notes_invoice" ON "credit_notes" ("invoice_id");`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "credit_note_counters" (
        "vendor_id"  uuid NOT NULL,
        "year"       int  NOT NULL,
        "last"       int  NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("vendor_id", "year")
      );`);
    for (const t of ['credit_notes', 'credit_note_counters']) {
      await q.query(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
      await q.query(`ALTER TABLE "${t}" FORCE ROW LEVEL SECURITY;`);
      await q.query(`DROP POLICY IF EXISTS "${t}_tenant_isolation" ON "${t}";`);
      await q.query(`
        CREATE POLICY "${t}_tenant_isolation" ON "${t}"
        USING ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid)
        WITH CHECK ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid);`);
    }
    // No DELETE: a credit note, like the invoice it corrects, stays on record.
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        GRANT SELECT, INSERT, UPDATE ON credit_notes, credit_note_counters TO pms_app;
      END IF;
    END $$;`);
    await q.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "delivered_at" timestamptz;`);
    // Invoices already emailed before this column existed count as delivered.
    // Per vendor, under its RLS context (invoices force row-level security).
    const vendors: Array<{ id: string }> = await q.query(`SELECT id FROM vendors`);
    for (const v of vendors) {
      await q.query(`SELECT set_config('app.current_vendor_id', $1, true)`, [v.id]);
      await q.query(`UPDATE "invoices" SET "delivered_at" = "created_at" WHERE "delivered_at" IS NULL AND "tenant_id" IS NOT NULL;`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "delivered_at";`);
    await q.query(`DROP TABLE IF EXISTS "credit_note_counters";`);
    await q.query(`DROP TABLE IF EXISTS "credit_notes";`);
  }
}
