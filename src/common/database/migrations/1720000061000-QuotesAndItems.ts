import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Quotes, and the agency's own list of items.
 *
 * ITEMS. What an agency charges for again and again ("Deep clean", "Access
 * tag"), with a default rate and VAT treatment, so a line on an invoice or a
 * quote is picked rather than retyped. Deactivated rather than deleted: old
 * invoices name them.
 *
 * QUOTES. A price agreed before the work: numbered `<PREFIX>-Q-<YEAR>-<000001>`
 * per agency per year (own counter, not the invoices'), lines like a once-off
 * invoice, a valid-until date, and a status — draft, sent, accepted, declined,
 * invoiced. "Expired" is not stored: it is a sent quote past its date. A quote
 * posts nothing to the ledger; converting it issues a once-off invoice and
 * records which.
 */
export class QuotesAndItems1720000061000 implements MigrationInterface {
  name = 'QuotesAndItems1720000061000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "invoice_items" (
        "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "vendor_id"   uuid NOT NULL,
        "code"        text,
        "name"        text NOT NULL,
        "description" text,
        "rate"        numeric NOT NULL DEFAULT 0,
        "vat_type"    text NOT NULL DEFAULT 'none' CHECK ("vat_type" IN ('standard', 'zero', 'exempt', 'none')),
        "active"      boolean NOT NULL DEFAULT true,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now()
      );`);
    await q.query(`CREATE INDEX IF NOT EXISTS "ix_invoice_items_vendor" ON "invoice_items" ("vendor_id", "active");`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "quotes" (
        "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "vendor_id"   uuid NOT NULL,
        "number"      text NOT NULL,
        "lease_id"    uuid NOT NULL,
        "tenant_id"   uuid,
        "status"      text NOT NULL DEFAULT 'draft'
                      CHECK ("status" IN ('draft', 'sent', 'accepted', 'declined', 'invoiced')),
        "issue_date"  date NOT NULL DEFAULT CURRENT_DATE,
        "valid_until" date NOT NULL,
        "line_items"  jsonb NOT NULL DEFAULT '[]',
        "subtotal"    numeric NOT NULL DEFAULT 0,
        "tax"         numeric NOT NULL DEFAULT 0,
        "total"       numeric NOT NULL DEFAULT 0,
        "notes"       text,
        "invoice_id"  uuid REFERENCES "invoices"("id"),
        "sent_at"     timestamptz,
        "decided_at"  timestamptz,
        "created_by"  uuid,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now()
      );`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "uq_quotes_vendor_number" ON "quotes" ("vendor_id", "number");`);
    await q.query(`CREATE INDEX IF NOT EXISTS "ix_quotes_vendor_created" ON "quotes" ("vendor_id", "created_at" DESC);`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "quote_counters" (
        "vendor_id"  uuid NOT NULL,
        "year"       int  NOT NULL,
        "last"       int  NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("vendor_id", "year")
      );`);

    for (const t of ['invoice_items', 'quotes', 'quote_counters']) {
      await q.query(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
      await q.query(`ALTER TABLE "${t}" FORCE ROW LEVEL SECURITY;`);
      await q.query(`DROP POLICY IF EXISTS "${t}_tenant_isolation" ON "${t}";`);
      await q.query(`
        CREATE POLICY "${t}_tenant_isolation" ON "${t}"
        USING ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid)
        WITH CHECK ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid);`);
    }
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON invoice_items, quotes TO pms_app;
        GRANT SELECT, INSERT, UPDATE ON quote_counters TO pms_app;
      END IF;
    END $$;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "quote_counters";`);
    await q.query(`DROP TABLE IF EXISTS "quotes";`);
    await q.query(`DROP TABLE IF EXISTS "invoice_items";`);
  }
}
