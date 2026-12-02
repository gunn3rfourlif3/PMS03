import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes the self-dealing check able to see anything.
 *
 * `PartnerCommissionsService.selfDealingRows()` compares a partner's contact
 * details against the contact details of the owners of every agency that
 * partner referred. That is an inherently cross-agency read, and it was being
 * run on the injected DataSource from two places that have no tenant context:
 * the platform-admin controller and the commission-accrual BullMQ job.
 *
 * `vendors` and `memberships` are both RLS'd on `app.current_vendor_id`, which
 * only the request interceptor sets, and only on its own transaction. So the
 * query's INNER JOIN to `vendors` matched nothing, every time: the blocking set
 * came back empty and the withholding rule never fired, while the admin report
 * showed no signals at all. A control that cannot fire is indistinguishable
 * from a control that found nothing, which is the part worth fixing.
 *
 * This is the same problem `platform_agencies()` and `platform_agency()` exist
 * to solve, so it gets the same answer: a SECURITY DEFINER reader, owned by the
 * migration role, which bypasses RLS for this one narrow, platform-scoped
 * query. Nothing else changes — the signal arithmetic stays in TypeScript,
 * where it is unit-tested.
 *
 * The output column is `agency_name`, not `vendor_name`: `vendor_name` is
 * already a function in this schema, and a RETURNS TABLE column name is in
 * scope inside the body. Every reference below is alias-qualified for the same
 * reason. The names are snake_case and unquoted on purpose — unquoted folds to
 * lowercase, which is what they already are, so there is nothing to mismatch.
 * The camelCase trap in `platform_agencies()` does not apply here.
 *
 * The `::text` casts are not decoration either. `vendors.name`, `users.email`
 * and `users.phone` are all `varchar`, so without them the body hands back
 * `varchar` and `varchar[]` against a signature promising `text` and `text[]`.
 * Postgres would most likely accept that as binary-coercible — but a
 * CREATE FUNCTION that depends on "most likely" fails at migration time on a
 * deploy, which is the worst place to find out. Casting costs nothing.
 */
export class PartnerSelfDealingReader1720000057000 implements MigrationInterface {
  name = 'PartnerSelfDealingReader1720000057000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION platform_self_dealing_pairs()
      RETURNS TABLE(
        partner_id uuid, partner_name text, contact_email text, contact_phone text,
        company text, vendor_id uuid, agency_name text,
        owner_emails text[], owner_phones text[]
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT p.id, p.name, p.contact_email, p.contact_phone, p.company,
               vs.vendor_id, v.name::text,
               COALESCE(array_agg(u.email::text) FILTER (WHERE u.email IS NOT NULL), '{}'::text[]),
               COALESCE(array_agg(u.phone::text) FILTER (WHERE u.phone IS NOT NULL), '{}'::text[])
          FROM vendor_subscriptions vs
          JOIN partners p ON p.id = vs.referred_by_partner_id
          JOIN vendors  v ON v.id = vs.vendor_id
          LEFT JOIN memberships m ON m.vendor_id = vs.vendor_id AND m.role = 'vendor_owner'
          LEFT JOIN users u ON u.id = m.user_id
         WHERE vs.referred_by_partner_id IS NOT NULL
         GROUP BY p.id, p.name, p.contact_email, p.contact_phone, p.company, vs.vendor_id, v.name;
      $$;`);

    // The app connects as pms_app, which is granted nothing by default.
    // Guarded because the role is created by scripts/setup-app-role.sql, not by
    // a migration, so it may legitimately not exist yet on a fresh volume.
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        GRANT EXECUTE ON FUNCTION platform_self_dealing_pairs() TO pms_app;
      END IF;
    END $$;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION IF EXISTS platform_self_dealing_pairs();`);
  }
}
