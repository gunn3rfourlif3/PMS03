import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sequential invoice numbers, and once-off invoices.
 *
 * NUMBERS. SARS expects a tax invoice to carry a serial number, and staff and
 * tenants need something they can read out over the phone. Each agency gets
 * `<PREFIX>-<YEAR>-<000001>`: the prefix is fixed once (stored at
 * vendors.config.invoicing.numberPrefix, derived from the agency's initials, so
 * renaming the agency does not renumber anything), the counter restarts each
 * calendar year in South African time, and `invoice_counters` hands numbers out
 * under a row lock in the same transaction as the invoice — a rolled-back
 * invoice gives its number back, so there are no gaps.
 *
 * Existing invoices are numbered here, in the order they were created, so the
 * invoice list has no blanks.
 *
 * ONCE-OFF INVOICES. Until now an invoice was the month's rent: one per lease
 * per period, enforced by `uq_invoice_vendor_lease_period`. Staff now also
 * issue once-off invoices (damage, a replacement key, a fee). `kind` tells
 * them apart, and the one-per-month rule, the bill run's worklist and late-fee
 * dunning all apply to the monthly kind only.
 */
export class InvoiceNumbers1720000060000 implements MigrationInterface {
  name = 'InvoiceNumbers1720000060000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "number" text;`);
    await q.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'monthly';`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "ck_invoices_kind";`);
    await q.query(`ALTER TABLE "invoices" ADD CONSTRAINT "ck_invoices_kind" CHECK ("kind" IN ('monthly', 'once_off'));`);

    // One monthly invoice per lease per period; once-off invoices are free of it.
    await q.query(`DROP INDEX IF EXISTS "uq_invoice_vendor_lease_period";`);
    await q.query(`
      CREATE UNIQUE INDEX "uq_invoice_vendor_lease_period"
        ON "invoices" ("vendor_id", "lease_id", "period") WHERE "kind" = 'monthly';`);
    await q.query(`CREATE INDEX IF NOT EXISTS "ix_invoices_vendor_created" ON "invoices" ("vendor_id", "created_at" DESC);`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "invoice_counters" (
        "vendor_id"  uuid NOT NULL,
        "year"       int  NOT NULL,
        "last"       int  NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("vendor_id", "year")
      );`);
    await q.query(`ALTER TABLE "invoice_counters" ENABLE ROW LEVEL SECURITY;`);
    await q.query(`ALTER TABLE "invoice_counters" FORCE ROW LEVEL SECURITY;`);
    await q.query(`DROP POLICY IF EXISTS "invoice_counters_tenant_isolation" ON "invoice_counters";`);
    await q.query(`
      CREATE POLICY "invoice_counters_tenant_isolation" ON "invoice_counters"
      USING ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid)
      WITH CHECK ("vendor_id" = current_setting('app.current_vendor_id', true)::uuid);`);
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        GRANT SELECT, INSERT, UPDATE ON invoice_counters TO pms_app;
      END IF;
    END $$;`);

    // ---- backfill: a prefix per agency, then number existing invoices ----
    const vendors: Array<{ id: string; name: string; prefix: string | null }> = await q.query(
      `SELECT id, name, config->'invoicing'->>'numberPrefix' AS prefix FROM vendors`,
    );
    for (const v of vendors) {
      const prefix = v.prefix || initialsPrefix(v.name);
      await q.query(`SELECT set_config('app.current_vendor_id', $1, true)`, [v.id]);
      await q.query(
        `UPDATE vendors
            SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{invoicing}',
                  COALESCE(config->'invoicing', '{}'::jsonb) || jsonb_build_object('numberPrefix', $2::text))
          WHERE id = $1`,
        [v.id, prefix],
      );
      await q.query(
        `WITH n AS (
           SELECT id,
                  EXTRACT(YEAR FROM created_at AT TIME ZONE 'Africa/Johannesburg')::int AS y,
                  ROW_NUMBER() OVER (
                    PARTITION BY EXTRACT(YEAR FROM created_at AT TIME ZONE 'Africa/Johannesburg')
                    ORDER BY created_at, id) AS rn
             FROM invoices
            WHERE vendor_id = $1 AND number IS NULL)
         UPDATE invoices i
            SET number = $2 || '-' || n.y || '-' || LPAD(n.rn::text, 6, '0')
           FROM n
          WHERE i.id = n.id`,
        [v.id, prefix],
      );
      await q.query(
        `INSERT INTO invoice_counters (vendor_id, year, last)
         SELECT vendor_id, EXTRACT(YEAR FROM created_at AT TIME ZONE 'Africa/Johannesburg')::int, COUNT(*)
           FROM invoices WHERE vendor_id = $1 GROUP BY 1, 2
         ON CONFLICT (vendor_id, year) DO UPDATE SET last = GREATEST(invoice_counters.last, EXCLUDED.last)`,
        [v.id],
      );
    }
    // A migration that cannot see every agency (not run as the owner or a
    // superuser, so RLS hid them) would leave invoices unnumbered and the
    // counters short — the next number would collide. Stop instead.
    const [left] = await q.query(`SELECT COUNT(*)::int AS n FROM invoices WHERE number IS NULL`);
    if (Number(left?.n ?? 0) > 0) {
      throw new Error(`${left.n} invoices could not be numbered. Run migrations as the database owner (MIGRATION_DATABASE_URL).`);
    }
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_invoices_vendor_number"
        ON "invoices" ("vendor_id", "number") WHERE "number" IS NOT NULL;`);

    // The bill run's worklist: a once-off invoice in a month must not stop
    // that month's rent being billed.
    await q.query(`
      CREATE OR REPLACE FUNCTION billing_active_leases(p_period text)
      RETURNS TABLE(vendor_id uuid, lease_id uuid, tenant_id uuid, rent_amount numeric)
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT l.vendor_id, l.id AS lease_id, l.tenant_id, l.rent_amount
        FROM leases l
        WHERE l.status = 'active'
          AND l.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM invoices i
            WHERE i.lease_id = l.id AND i.period = p_period AND i.kind = 'monthly'
          );
      $$;`);

    // Late fees are a percentage of overdue RENT and the overdue notice speaks
    // of rent; a once-off charge gets neither until that is designed.
    await q.query(`
      CREATE OR REPLACE FUNCTION overdue_invoices()
      RETURNS TABLE(vendor_id uuid, invoice_id uuid)
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT i.vendor_id, i.id AS invoice_id
        FROM invoices i
        WHERE i.status IN ('issued', 'partly_paid')
          AND i.late_fee_applied = false
          AND i.kind = 'monthly'
          AND i.due_date < CURRENT_DATE;
      $$;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION overdue_invoices()
      RETURNS TABLE(vendor_id uuid, invoice_id uuid)
      LANGUAGE sql SECURITY DEFINER SET search_path = public
      AS $$
        SELECT i.vendor_id, i.id AS invoice_id FROM invoices i
        WHERE i.status IN ('issued', 'partly_paid') AND i.late_fee_applied = false AND i.due_date < CURRENT_DATE;
      $$;`);
    await q.query(`
      CREATE OR REPLACE FUNCTION billing_active_leases(p_period text)
      RETURNS TABLE(vendor_id uuid, lease_id uuid, tenant_id uuid, rent_amount numeric)
      LANGUAGE sql SECURITY DEFINER SET search_path = public
      AS $$
        SELECT l.vendor_id, l.id AS lease_id, l.tenant_id, l.rent_amount FROM leases l
        WHERE l.status = 'active' AND l.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.lease_id = l.id AND i.period = p_period);
      $$;`);
    await q.query(`DROP INDEX IF EXISTS "uq_invoices_vendor_number";`);
    await q.query(`DROP INDEX IF EXISTS "ix_invoices_vendor_created";`);
    // Fails if a lease has a once-off invoice in a month it also has rent for:
    // those once-off invoices would have to be dealt with first.
    await q.query(`DROP INDEX IF EXISTS "uq_invoice_vendor_lease_period";`);
    await q.query(`CREATE UNIQUE INDEX "uq_invoice_vendor_lease_period" ON "invoices" ("vendor_id","lease_id","period");`);
    await q.query(`DROP TABLE IF EXISTS "invoice_counters";`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "ck_invoices_kind";`);
    await q.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "kind";`);
    await q.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "number";`);
  }
}

/**
 * Frozen copy of `defaultInvoicePrefix` (invoice-number.ts): a migration must
 * keep producing what it produced on the day it ran.
 */
function initialsPrefix(name: string): string {
  const words = String(name ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const p = words.length >= 2 ? words.slice(0, 3).map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3);
  return p.length >= 2 ? p : 'INV';
}
