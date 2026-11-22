import { BadRequestException, Inject, Injectable, InternalServerErrorException, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { TenantRunner } from '@common/tenancy/tenant-runner.service';
import { MediaService, UploadedFileLike } from '@modules/media/media.service';
import { renderEmail } from '@common/email/email';
import { agencySender, emailBrandForVendor, emailMarkBase, mailSafeLogo } from '@common/email/email-brand';
import { CHANNEL_PROVIDERS, ChannelProvider, Channel } from '@providers/notification/notification-provider.interface';
import { cascadeSend, parseChannels } from '@providers/notification/cascade';
import { toE164 } from '@common/phone/e164';
import { LeaseAgreement } from './lease-agreement.entity';
import { renderLeaseAgreement, renderLeaseWithAttachment, mergeLeaseTemplate, LEASE_PLACEHOLDERS, LeaseAgreementData } from './lease-agreement.html';
import { deploymentCapabilities } from '@common/config/deployment-profile';

export interface CreateLeaseAgreementInput {
  leaseId: string;
  tenantId: string;
  unitId: string;
  tenantName: string;
  tenantEmail?: string;
  tenantIdNumber?: string;
  rentAmount: number;
  startDate: string;
  endDate?: string;
  depositAmount?: number;
  /** When false, don't send the built-in sign-link email (caller sends its own). */
  sendEmail?: boolean;
}

/**
 * Where a freshly created lease agreement is signed.
 *
 * WITH e-signature (modes B and C): the tenant's own signing page, as before.
 *
 * WITHOUT it (mode A, the sealed on-site install): an INTERNAL staff route that
 * renders the lease for printing. There is no published address, so a tenant
 * signing link points at a server the tenant cannot reach — a link that looks
 * right and silently cannot work is worse than no link.
 *
 * Pure, so the branch is testable without a tenant context.
 */
export function signatureUrlFor(base: string, ref: string, eSignature: boolean): string {
  const b = (base ?? '').replace(/\/+$/, '');
  return eSignature ? `${b}/sign/${ref}` : `${b}/leases/print/${ref}`;
}

@Injectable()
export class LeaseAgreementService {
  private readonly log = new Logger('LeaseAgreement');
  private readonly signBase = (process.env.SIGN_BASE ?? '').replace(/\/+$/, '');

  constructor(
    private readonly tenant: TenantContextService,
    private readonly tenantRunner: TenantRunner,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly media: MediaService,
    @Optional() @Inject(CHANNEL_PROVIDERS) private readonly channels?: Map<Channel, ChannelProvider>,
  ) {}

  /** Generate a lease agreement for a lease and email the tenant a signing link. */
  async createForLease(input: CreateLeaseAgreementInput): Promise<{ ref: string; signUrl: string; fileUrl: string }> {
    const [unitRow] = await this.tenant.getManager().query(
      `SELECT u.label AS "unitLabel", p.name AS "propertyName", p.address AS address
       FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = $1`,
      [input.unitId],
    );
    const [vendorRow] = await this.tenant.getManager().query(
      `SELECT name, config FROM vendors WHERE id = $1`, [this.tenant.vendorId],
    );
    const branding = (typeof vendorRow?.config === 'string' ? JSON.parse(vendorRow.config) : vendorRow?.config)?.branding ?? {};
    const contact = branding.contact ?? {};

    const data: LeaseAgreementData = {
      agencyName: vendorRow?.name ?? 'Your agency',
      agencyEmail: contact.email,
      agencyPhone: contact.phone,
      tenantName: input.tenantName,
      tenantEmail: input.tenantEmail,
      tenantIdNumber: input.tenantIdNumber,
      propertyName: unitRow?.propertyName ?? '',
      unitLabel: unitRow?.unitLabel,
      addressText: formatAddress(unitRow?.address),
      rentAmount: input.rentAmount,
      depositAmount: input.depositAmount,
      startDate: input.startDate,
      endDate: input.endDate,
      generatedOn: new Date().toISOString().slice(0, 10),
    };

    const { url: fileUrl } = await this.media.saveHtml(await this.renderHtml(data));
    const ref = `las_${randomUUID()}`;
    const repo = this.tenant.getRepository(LeaseAgreement);
    await repo.save(repo.create({
      vendorId: this.tenant.vendorId ?? undefined,
      leaseId: input.leaseId,
      tenantId: input.tenantId,
      ref,
      fileUrl,
      renderData: data as unknown as Record<string, unknown>,
      status: 'sent',
    }));

    // THE MODE A SIGNATURE PATH. `createForLease` mints its own ref and URL and
    // never calls ESIGN_PROVIDER, so binding a print-and-sign provider was not
    // enough on its own — the branch has to be here, where the URL is built.
    const eSignature = deploymentCapabilities().eSignature;
    const signUrl = signatureUrlFor(this.signBase, ref, eSignature);

    // No tenant mail in a sealed install. There is no outbound path to a tenant,
    // and mailing someone a link to a server they cannot reach is worse than
    // sending nothing: it looks like the system worked.
    if (eSignature && input.sendEmail !== false) {
      await this.sendSignLinkEmail({
        to: input.tenantEmail,
        tenantName: input.tenantName,
        agencyName: data.agencyName,
        branding,
        signUrl,
      });
    }

    return { ref, signUrl, fileUrl };
  }

  /** PUBLIC: what the signing page needs, resolved by the unguessable ref. */
  async publicGet(ref: string): Promise<{ status: string; fileUrl: string; signerName?: string; signedAt?: string }> {
    const rows = await this.ds.query('SELECT public_lease_agreement($1) AS d', [ref]);
    const d = rows[0]?.d;
    const parsed = typeof d === 'string' ? JSON.parse(d) : d;
    if (!parsed) throw new NotFoundException('This signing link is not valid.');
    return { status: parsed.status, fileUrl: parsed.fileUrl, signerName: parsed.signerName, signedAt: parsed.signedAt };
  }

  /** PUBLIC: the tenant signs. Idempotent; records name, time and IP. */
  async complete(ref: string, fullName: string, ip?: string): Promise<{ status: string }> {
    if (!fullName || fullName.trim().length < 2) throw new BadRequestException('Please enter your full name to sign.');
    const rows = await this.ds.query('SELECT public_lease_agreement($1) AS d', [ref]);
    const d = rows[0]?.d;
    const parsed = typeof d === 'string' ? JSON.parse(d) : d;
    if (!parsed?.vendorId) throw new NotFoundException('This signing link is not valid.');

    await this.tenantRunner.runInVendorContext(parsed.vendorId, async () => {
      const repo = this.tenant.getRepository(LeaseAgreement);
      const row = await repo.findOne({ where: { ref } });
      if (!row) throw new NotFoundException('Not found');
      if (row.status === 'signed') return;

      const signedAt = new Date();
      const data = row.renderData as unknown as LeaseAgreementData;
      // Re-render (custom template or fallback) with the signature block appended.
      const signedHtml = await this.renderHtml({
        ...data,
        signature: { name: fullName, signedAt: signedAt.toISOString(), ip },
      });
      const { url } = await this.media.saveHtml(signedHtml);

      row.status = 'signed';
      row.signerName = fullName;
      row.signerIp = ip;
      row.signedAt = signedAt;
      row.fileUrl = url;
      await repo.save(row);

      // Access is granted only now: flip the tenant's membership to active so
      // they can sign in to the resident portal. Vendor-scoped via RLS.
      await this.tenant.getManager().query(
        `UPDATE memberships SET status = 'active', updated_at = now()
         WHERE user_id = $1 AND role = 'tenant' AND status <> 'active'`,
        [row.tenantId],
      ).catch((e: any) => this.log.error(`Membership activation for ${row.tenantId} failed: ${e.message}`));

      // Welcome the tenant over the channel cascade (WhatsApp primary → email).
      await this.sendTenantWelcome({
        tenantId: row.tenantId,
        firstName: fullName.split(' ')[0] || 'there',
        agencyName: data.agencyName,
        email: data.tenantEmail,
      });
      await this.email(data.agencyEmail, `Lease agreement signed by ${fullName}`,
        `${fullName} has electronically signed their lease agreement${data.propertyName ? ` for ${data.propertyName}` : ''} on ${signedAt.toISOString()}.`)
        .catch(() => undefined);
    });

    return { status: 'signed' };
  }

  /**
   * Render the lease HTML. Priority: (1) the agency's UPLOADED lease document
   * (schedule + attachment), (2) a pasted {{placeholder}} template, else (3) the
   * built-in SA starter.
   */
  private async renderHtml(data: LeaseAgreementData): Promise<string> {
    const config = await this.vendorConfig();
    const fileUrl: string = (config.leaseTemplateFileUrl ?? '').trim();
    if (fileUrl) return renderLeaseWithAttachment(data, fileUrl);
    const template: string = (config.leaseTemplate ?? '').trim();
    return template ? mergeLeaseTemplate(template, data) : renderLeaseAgreement(data);
  }

  private async vendorConfig(): Promise<Record<string, any>> {
    const [row] = await this.tenant.getManager().query('SELECT config FROM vendors WHERE id = $1', [this.tenant.vendorId]);
    return typeof row?.config === 'string' ? JSON.parse(row.config) : (row?.config ?? {});
  }

  /** Staff: read the agency's lease template config. */
  async getTemplate(): Promise<{ template: string; templateFileUrl: string; placeholders: string[] }> {
    const config = await this.vendorConfig();
    return {
      template: config.leaseTemplate ?? '',
      templateFileUrl: config.leaseTemplateFileUrl ?? '',
      placeholders: [...LEASE_PLACEHOLDERS],
    };
  }

  /** Staff: upload your own lease document (PDF or image). This becomes the lease used on approval. */
  async setTemplateFile(file: UploadedFileLike): Promise<{ templateFileUrl: string }> {
    const { url } = await this.media.saveProof(file);
    await this.tenant.getManager().query(
      `UPDATE vendors SET config = COALESCE(config, '{}'::jsonb) || jsonb_build_object('leaseTemplateFileUrl', $1::text),
              updated_at = now() WHERE id = $2`,
      [url, this.tenant.vendorId],
    );
    return { templateFileUrl: url };
  }

  /** Staff: remove the uploaded lease document (reverts to placeholder template / starter). */
  async clearTemplateFile(): Promise<{ ok: true }> {
    await this.tenant.getManager().query(
      `UPDATE vendors SET config = (COALESCE(config, '{}'::jsonb) - 'leaseTemplateFileUrl'), updated_at = now() WHERE id = $1`,
      [this.tenant.vendorId],
    );
    return { ok: true };
  }

  /** Staff: save the agency's lease template. Empty string reverts to the built-in default. */
  async setTemplate(template: string): Promise<{ template: string }> {
    await this.tenant.getManager().query(
      `UPDATE vendors SET config = COALESCE(config, '{}'::jsonb) || jsonb_build_object('leaseTemplate', $1::text),
              updated_at = now() WHERE id = $2`,
      [template ?? '', this.tenant.vendorId],
    );
    return { template: template ?? '' };
  }

  /** Staff: generate + send a lease agreement for an EXISTING lease (e.g. leases created before this feature). */
  async createForExistingLease(leaseId: string): Promise<{ ref: string; signUrl: string }> {
    const [lease] = await this.tenant.getManager().query(
      `SELECT id, unit_id AS "unitId", tenant_id AS "tenantId", rent_amount AS "rentAmount",
              start_date AS "startDate", end_date AS "endDate"
       FROM leases WHERE id = $1 AND deleted_at IS NULL`,
      [leaseId],
    );
    if (!lease) throw new NotFoundException('Lease not found');
    if (!lease.tenantId) throw new BadRequestException('This lease has no tenant to send to.');
    const [user] = await this.ds.query('SELECT name, email FROM users WHERE id = $1', [lease.tenantId]);
    const asDate = (v: any) => (v ? (typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10)) : undefined);

    const res = await this.createForLease({
      leaseId: lease.id,
      tenantId: lease.tenantId,
      unitId: lease.unitId,
      tenantName: user?.name ?? 'Tenant',
      tenantEmail: user?.email,
      rentAmount: Number(lease.rentAmount),
      startDate: asDate(lease.startDate) ?? new Date().toISOString().slice(0, 10),
      endDate: asDate(lease.endDate),
    });
    return { ref: res.ref, signUrl: res.signUrl };
  }

  /** Tenant: their latest lease agreement (to review + sign in-app). */
  async mine(userId: string): Promise<{ ref: string; status: string; signUrl: string; fileUrl: string } | null> {
    const row = await this.tenant.getRepository(LeaseAgreement).findOne({
      where: { tenantId: userId }, order: { createdAt: 'DESC' },
    });
    if (!row) return null;
    return { ref: row.ref, status: row.status, signUrl: `${this.signBase}/sign/${row.ref}`, fileUrl: row.fileUrl };
  }

  /** Staff: agreements for a lease (or all). */
  /**
   * Awaiting signature: the latest agreement per lease, where that one is
   * still 'sent'. Only the latest counts — an agreement replaced by a newer
   * one, or later signed, is not waiting on anyone.
   */
  awaiting(): Promise<unknown[]> {
    return this.tenant.getManager().query(`
      SELECT * FROM (
        SELECT DISTINCT ON (a.lease_id)
               a.id, a.ref, a.lease_id AS "leaseId", a.status, a.created_at AS "sentAt",
               u.label AS unit, p.name AS "propertyName", tu.name AS "tenantName", tu.email AS "tenantEmail",
               l.status AS "leaseStatus", l.start_date AS "startDate"
          FROM lease_agreements a
          JOIN leases l ON l.id = a.lease_id
          JOIN units u ON u.id = l.unit_id
          LEFT JOIN properties p ON p.id = u.property_id
          LEFT JOIN users tu ON tu.id = a.tenant_id
         ORDER BY a.lease_id, a.created_at DESC
      ) latest
      WHERE latest.status = 'sent'
      ORDER BY latest."sentAt";
    `);
  }

  list(leaseId?: string): Promise<LeaseAgreement[]> {
    const repo = this.tenant.getRepository(LeaseAgreement);
    return repo.find({ where: leaseId ? { leaseId } : {}, order: { createdAt: 'DESC' } });
  }

  /**
   * The "please sign" email, shared by first send and resend so the two can
   * never drift apart. Best-effort: a delivery failure is logged, never thrown,
   * because neither caller should fail on it.
   */
  private async sendSignLinkEmail(args: {
    to?: string;
    tenantName?: string;
    agencyName: string;
    branding: Record<string, any>;
    signUrl: string;
    /**
     * Surface a delivery failure instead of only logging it. The first send is
     * a side effect of creating the agreement and must not fail it; a resend IS
     * the request, so the tenant must not be told "sent" when nothing was.
     */
    throwOnFailure?: boolean;
  }): Promise<void> {
    const firstName = args.tenantName?.split(' ')[0] || 'there';
    const b = args.branding ?? {};
    const ok = await this.email(args.to,
      `Please sign your lease agreement — ${args.agencyName}`,
      `Hi ${firstName},\n\nYour lease agreement is ready to sign. Please review and sign it here:\n${args.signUrl}\n\nOnce signed, we'll finalise everything. Thank you.\n\n— ${args.agencyName}`,
      renderEmail({
        agencyName: args.agencyName,
        brandColor: b.colors?.brand,
        logoUrl: mailSafeLogo(b.logo?.imageUrl),
        markUrl: emailMarkBase(),
        heading: `Hi ${firstName}, your lease is ready to sign`,
        paragraphs: ['Please review your lease agreement and sign it online — it only takes a moment.'],
        buttons: [{ label: 'Review & sign your lease', url: args.signUrl }],
        footerNote: "Once signed, we'll finalise everything. Thank you.",
      }),
      agencySender({ agencyName: args.agencyName, contact: b.contact }),
    ).catch((e) => {
      this.log.error(`sign email failed: ${e.message}`);
      if (args.throwOnFailure) throw e;
      return false;
    });
    // A provider that declines (no credentials, bounce, rate limit) returns
    // false rather than throwing, so the resend path has to check the result.
    if (!ok && args.throwOnFailure) throw new Error('sign link email was not delivered');
  }

  /**
   * PUBLIC, UNAUTHENTICATED: resend the signing link to its own tenant.
   *
   * Reached from the login screen, where a tenant with an unsigned lease is
   * refused a session and so cannot use `mine()`. Two rules shape it:
   *
   * 1. It ALWAYS resolves to `{ ok: true }`, whatever it finds. The caller
   *    supplies an email or phone number and learns nothing back, so this is
   *    not an account-enumeration oracle. Throttling is on the controller.
   * 2. It resends the EXISTING ref rather than generating a new agreement, so
   *    links already sitting in the tenant's inbox keep working and no second
   *    document is rendered.
   *
   * The destination is never used as the recipient: mail goes to the address on
   * the user record, so this cannot be used to redirect a link to an attacker.
   */
  async resendSigningLink(destination: string): Promise<{ ok: true }> {
    const dest = (destination ?? '').trim();
    if (!dest) return { ok: true };

    try {
      const isEmail = dest.includes('@');
      const phone = isEmail ? undefined : (toE164(dest) ?? dest);
      const [user] = await this.ds.query(
        isEmail
          ? 'SELECT id, name, email FROM users WHERE lower(email) = lower($1) LIMIT 1'
          : 'SELECT id, name, email FROM users WHERE phone = $1 LIMIT 1',
        [isEmail ? dest : phone],
      );
      if (!user?.id || !user.email) return { ok: true };

      const rows = await this.ds.query('SELECT auth_pending_signing_link($1) AS d', [user.id]);
      const d = rows[0]?.d;
      const parsed = typeof d === 'string' ? JSON.parse(d) : d;
      if (!parsed?.vendorId || !parsed?.ref) return { ok: true };

      await this.tenantRunner.runInVendorContext(parsed.vendorId, async () => {
        const [vendorRow] = await this.tenant.getManager().query(
          `SELECT name, config FROM vendors WHERE id = $1`, [parsed.vendorId],
        );
        const branding = (typeof vendorRow?.config === 'string'
          ? JSON.parse(vendorRow.config)
          : vendorRow?.config)?.branding ?? {};
        await this.sendSignLinkEmail({
          to: user.email,
          tenantName: user.name,
          agencyName: vendorRow?.name ?? 'Your agency',
          branding,
          signUrl: `${this.signBase}/sign/${parsed.ref}`,
          throwOnFailure: true,
        });
      });
      this.log.log(`signing link resent for user ${user.id}`);
    } catch (e: any) {
      /*
       * Only an unexpected fault reaches here — a missing DB function, a dead
       * mail provider, a broken vendor row. The "nothing to resend" cases
       * return above, so failing loudly here does not leak whether the
       * destination exists: an unknown address never gets this far.
       *
       * It matters because the alternative is the worst outcome available:
       * the tenant is told the link was sent, no link exists, and the only
       * trace is a log line nobody is reading.
       */
      this.log.error(`resendSigningLink failed: ${e?.message}`);
      throw new InternalServerErrorException(
        'We could not resend your signing link just now. Please try again in a few minutes.',
      );
    }
    return { ok: true };
  }

  /**
   * Returns whether the message actually went. A provider that answers
   * `{ ok: false }` throws nothing, so a caller that needs to know delivery
   * succeeded has to read the result, not just the absence of an exception.
   */
  private async email(
    to: string | undefined, subject: string, body: string, html?: string,
    sender: ReturnType<typeof agencySender> = {},
  ): Promise<boolean> {
    if (!to || !this.channels) return false;
    const provider = this.channels.get('email');
    if (!provider) return false;
    const res = await provider.send({ to, subject, body, html, ...sender });
    if (!res.ok) this.log.error(`email to ${to} failed: ${res.error ?? 'unknown'}`);
    return !!res.ok;
  }

  /**
   * Welcome a newly-activated tenant over the channel cascade: WhatsApp (utility
   * template) first, email fallback. Best-effort — never throws, so signing always
   * completes even if delivery fails. The portal URL lives in the approved
   * WhatsApp template; email carries it in the button.
   */
  private async sendTenantWelcome(args: { tenantId: string; firstName: string; agencyName: string; email?: string }): Promise<void> {
    if (!this.channels) return;
    const [u] = await this.ds.query(`SELECT email, phone FROM users WHERE id = $1`, [args.tenantId]);
    const contacts = { email: args.email ?? u?.email ?? null, phone: toE164(u?.phone) };
    const portalUrl = process.env.TENANT_APP_URL?.trim() || 'https://app.locare.co.za';
    const order = parseChannels(process.env.WELCOME_CHANNELS || process.env.OTP_CHANNELS, ['whatsapp', 'email']);
    const waTemplate = process.env.WHATSAPP_WELCOME_TEMPLATE ?? 'locare_welcome';
    const subject = `Welcome to ${args.agencyName} 🎉`;
    const body = `Hi ${args.firstName}, your ${args.agencyName} tenant account is ready. Open the app to view your lease, pay rent and log maintenance: ${portalUrl}`;
    const brand = await emailBrandForVendor(this.tenant.getManager(), this.tenant.vendorId);
    const html = renderEmail({
      ...brand,
      agencyName: args.agencyName,
      heading: `Welcome aboard, ${args.firstName}!`,
      paragraphs: [
        "We've recorded your signed lease agreement — thank you.",
        'Your resident portal is now ready. Sign in to pay rent, log maintenance and message our team.',
      ],
      buttons: [{ label: 'Open your portal', url: portalUrl }],
    });

    const result = await cascadeSend(this.channels, order, contacts, (channel, to) => ({
      to,
      subject,
      body,
      ...(channel === 'email' ? { html } : {}),
      ...(channel === 'whatsapp'
        ? { template: { name: waTemplate, vars: [args.firstName, args.agencyName], kind: 'utility' as const } }
        : {}),
    })).catch((e) => { this.log.error(`tenant welcome failed: ${e.message}`); return null; });

    if (result) this.log.log(`Tenant welcome to ${args.tenantId} via ${result.channel}`);
    else this.log.warn(`Tenant welcome to ${args.tenantId} not delivered (no channel/contact)`);
  }
}

function formatAddress(a: any): string {
  if (!a || typeof a !== 'object') return '';
  const parts = [a.line1, a.street, a.suburb, a.city, a.province].filter(Boolean);
  return parts.join(', ');
}
