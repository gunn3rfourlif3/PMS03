import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { renderEmail } from '@common/email/email';
import { agencySender, emailBrandForVendor } from '@common/email/email-brand';
import { CHANNEL_PROVIDERS, Channel, ChannelProvider } from '@providers/notification/notification-provider.interface';
import { User } from '@modules/identity/user.entity';
import { Membership } from '@modules/identity/membership.entity';
import { AREAS, Area, cleanPermissions, effectivePermissions, staffLimitFrom } from './permissions';

export interface StaffMember {
  membershipId: string;
  userId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  permissions: Area[];
  addedAt: string;
}

/**
 * The agency owner managing their staff: add, remove, and set each person's
 * areas, within the agency's user limit. Everything runs in the caller's
 * agency context (RLS), so an owner can only ever see or change their own
 * agency's people. The owner is not a seat: the limit counts managers only.
 */
@Injectable()
export class StaffService {
  private readonly log = new Logger(StaffService.name);

  constructor(
    private readonly tenant: TenantContextService,
    @InjectDataSource() private readonly ds: DataSource,
    @Optional() @Inject(CHANNEL_PROVIDERS) private readonly channels?: Map<Channel, ChannelProvider>,
  ) {}

  /** What the signed-in staff member may use — drives the menu. */
  async me(): Promise<{ isOwner: boolean; permissions: Area[]; firstName: string | null }> {
    const userId = this.tenant.get()?.userId;
    const rows = await this.tenant.getManager().query(
      `SELECT role, scope FROM memberships
        WHERE user_id = $1 AND vendor_id = $2 AND status = 'active' AND deleted_at IS NULL`,
      [userId, this.tenant.vendorId],
    );
    // users is not vendor-scoped; the first name greets them on the dashboard.
    const [u] = await this.ds.query('SELECT name FROM users WHERE id = $1', [userId]);
    const firstName = String(u?.name ?? '').trim().split(/\s+/)[0] || null;
    if (rows.some((r: any) => r.role === 'vendor_owner')) return { isOwner: true, permissions: [...AREAS], firstName };
    const m = rows.find((r: any) => r.role === 'property_manager');
    return { isOwner: false, permissions: m ? effectivePermissions(m.scope) : [], firstName };
  }

  async list(): Promise<{ limit: number; used: number; areas: readonly Area[]; owners: { name: string | null; email: string | null }[]; members: StaffMember[] }> {
    const mgr = this.tenant.getManager();
    const [cfg] = await mgr.query('SELECT config FROM vendors WHERE id = $1', [this.tenant.vendorId]);
    const rows = await mgr.query(
      `SELECT m.id AS "membershipId", m.user_id AS "userId", m.role, m.status, m.scope,
              m.created_at AS "addedAt", u.name, u.email, u.phone
         FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.vendor_id = $1 AND m.deleted_at IS NULL
          AND m.role IN ('vendor_owner', 'property_manager') AND m.status <> 'revoked'
        ORDER BY m.created_at`,
      [this.tenant.vendorId],
    );
    const members: StaffMember[] = rows
      .filter((r: any) => r.role === 'property_manager')
      .map((r: any) => ({
        membershipId: r.membershipId, userId: r.userId, name: r.name, email: r.email, phone: r.phone,
        status: r.status, permissions: effectivePermissions(r.scope), addedAt: r.addedAt,
      }));
    return {
      limit: staffLimitFrom(cfg?.config),
      used: members.length,
      areas: AREAS,
      owners: rows.filter((r: any) => r.role === 'vendor_owner').map((r: any) => ({ name: r.name, email: r.email })),
      members,
    };
  }

  async add(input: { name?: string; email?: string; permissions?: unknown }): Promise<StaffMember> {
    const email = String(input.email ?? '').trim().toLowerCase();
    const name = String(input.name ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('A valid email address is needed: it is how they sign in.');
    if (!name) throw new BadRequestException('A name is needed.');
    const permissions = cleanPermissions(input.permissions);

    const { limit, used } = await this.list();
    const users = this.ds.getRepository(User);
    let user = await users.findOne({ where: { email } });
    const memberships = this.tenant.getRepository(Membership);
    const existing = user ? await memberships.findOne({ where: { userId: user.id } }) : null;

    if (existing && existing.role !== 'property_manager') {
      // One membership per person per agency (a unique index): someone who is
      // already this agency's tenant or owner cannot also be added as staff.
      throw new ConflictException(`${email} already has a different role at this agency.`);
    }
    if (existing && existing.status === 'active') throw new ConflictException(`${email} is already a user.`);
    if (used >= limit) {
      throw new ForbiddenException(`This agency has used all ${limit} of its users. Remove someone, or ask Locare to raise the limit.`);
    }

    if (!user) user = await users.save(users.create({ email, name }));
    else if (!user.name) { user.name = name; await users.save(user); }

    let m: Membership;
    if (existing) {
      // Re-adding someone who was removed: restore, with the switches chosen now.
      existing.status = 'active';
      existing.scope = { ...(existing.scope ?? {}), permissions };
      m = await memberships.save(existing);
    } else {
      m = await memberships.save(memberships.create({
        vendorId: this.tenant.vendorId ?? undefined,
        userId: user.id,
        role: 'property_manager',
        status: 'active',
        scope: { permissions },
      }));
    }
    await this.welcome(email, user.name ?? name).catch((e) => this.log.warn(`welcome email to ${email} failed: ${e.message}`));
    return {
      membershipId: m.id, userId: user.id, name: user.name ?? name, email, phone: user.phone ?? null,
      status: m.status, permissions, addedAt: String(m.createdAt ?? new Date().toISOString()),
    };
  }

  async setPermissions(membershipId: string, input: unknown): Promise<{ permissions: Area[] }> {
    const m = await this.manager(membershipId);
    const permissions = cleanPermissions(input);
    m.scope = { ...(m.scope ?? {}), permissions };
    await this.tenant.getRepository(Membership).save(m);
    return { permissions };
  }

  /**
   * Remove: the membership is kept as 'revoked' rather than deleted, so the
   * history of who did what still resolves to a person, and re-adding them is
   * a restore. Sign-in ignores it, and RolesGuard refuses their next request.
   */
  async remove(membershipId: string): Promise<{ removed: true }> {
    const m = await this.manager(membershipId);
    m.status = 'revoked';
    await this.tenant.getRepository(Membership).save(m);
    return { removed: true };
  }

  /** A manager membership in this agency — never the owner's, never another agency's. */
  private async manager(membershipId: string): Promise<Membership> {
    const m = await this.tenant.getRepository(Membership).findOne({ where: { id: membershipId } });
    if (!m || m.status === 'revoked') throw new NotFoundException('User not found');
    if (m.role !== 'property_manager') throw new ForbiddenException('Only staff users can be changed here; the agency owner always has full access.');
    return m;
  }

  private async welcome(email: string, name: string): Promise<void> {
    const provider = this.channels?.get('email');
    if (!provider) return;
    const brand = await emailBrandForVendor(this.tenant.getManager(), this.tenant.vendorId);
    const agency = brand.agencyName ?? 'your agency';
    const url = (process.env.BACKOFFICE_URL ?? '').replace(/\/+$/, '');
    const first = name.split(/\s+/)[0] || 'there';
    const line = `${agency} has given you access to its back office. Sign in with this email address — we'll send you a one-time code, so there is no password to remember.`;
    await provider.send({
      to: email,
      subject: `You've been added to ${agency}`,
      body: `Hi ${first},\n\n${line}${url ? `\n\nSign in: ${url}` : ''}\n\n— ${agency}`,
      html: renderEmail({
        ...brand,
        heading: `Welcome to ${agency}`,
        paragraphs: [`Hi ${first},`, line],
        buttons: url ? [{ label: 'Sign in', url }] : [],
      }),
      ...agencySender(brand),
    });
  }
}
