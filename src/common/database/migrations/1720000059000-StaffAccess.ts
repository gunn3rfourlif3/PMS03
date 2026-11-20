import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Staff privileges are checked on every staff request (RolesGuard), live from
 * the membership, so a revoked area or a removed user is refused on the next
 * request rather than when their token expires. The guard runs before any
 * agency context is set, and memberships are RLS-scoped, so it reads through
 * this narrow SECURITY DEFINER function — the same pattern sign-in uses
 * (auth_memberships_for_user). It returns one user's membership in one agency
 * and nothing else.
 *
 * No table change: privileges live in memberships.scope (jsonb, existing) and
 * the per-agency limit in vendors.config.staff (jsonb, existing). A removed
 * staff member is status 'revoked', which sign-in already ignores (it only
 * reads 'active').
 */
export class StaffAccess1720000059000 implements MigrationInterface {
  name = 'StaffAccess1720000059000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION staff_access(p_user uuid, p_vendor uuid)
      RETURNS TABLE(role text, status text, scope jsonb)
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT role, status, scope
        FROM memberships
        WHERE user_id = p_user AND vendor_id = p_vendor AND deleted_at IS NULL;
      $$;`);
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
          GRANT EXECUTE ON FUNCTION staff_access(uuid, uuid) TO pms_app;
        END IF;
      END $$;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION IF EXISTS staff_access(uuid, uuid);`);
  }
}
