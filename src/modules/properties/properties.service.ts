import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { Unit, UnitStatus } from './unit.entity';
import { Property } from './property.entity';

/**
 * Properties + units CRUD. All reads/writes run through the RLS-scoped
 * EntityManager, and vendorId is stamped on writes (defence in depth).
 */
@Injectable()
export class PropertiesService {
  constructor(private readonly tenant: TenantContextService) {}

  ping(): string {
    return 'Properties module ready';
  }

  // ---- Properties ----
  listProperties(): Promise<unknown[]> {
    return this.tenant.getManager().query(`
      SELECT p.id, p.name, p.type, p.owner_id, p.address, o.name AS owner_name,
             (p.attributes->>'commercial')::boolean IS TRUE AS commercial,
             COUNT(u.id) FILTER (WHERE u.deleted_at IS NULL) AS unit_count,
             COUNT(u.id) FILTER (WHERE u.status = 'occupied' AND u.deleted_at IS NULL) AS occupied_count
      FROM properties p
      LEFT JOIN owners o ON o.id = p.owner_id
      LEFT JOIN units u ON u.property_id = p.id
      WHERE p.deleted_at IS NULL
      GROUP BY p.id, o.name
      ORDER BY p.name;
    `);
  }

  createProperty(data: Partial<Property>): Promise<Property> {
    const repo = this.tenant.getRepository(Property);
    return repo.save(repo.create({ ...data, vendorId: this.tenant.vendorId ?? undefined }));
  }

  async updateProperty(id: string, data: Partial<Property>): Promise<Property> {
    const repo = this.tenant.getRepository(Property);
    const p = await repo.findOne({ where: { id } });
    if (!p) throw new NotFoundException('Property not found');
    if (data.name !== undefined) p.name = data.name;
    if (data.type !== undefined) p.type = data.type;
    if (data.ownerId !== undefined) p.ownerId = data.ownerId || undefined;
    if (data.address !== undefined) p.address = data.address;
    // Only `commercial` is editable here, merged so other attributes survive.
    // It decides whether rent on this property carries VAT (see vatApplies).
    const commercial = (data.attributes as { commercial?: unknown } | undefined)?.commercial;
    if (commercial !== undefined) p.attributes = { ...(p.attributes ?? {}), commercial: commercial === true };
    return repo.save(p);
  }

  async removeProperty(id: string): Promise<{ id: string; deleted: true }> {
    const units = await this.tenant.getRepository(Unit).count({ where: { propertyId: id } });
    if (units > 0) throw new BadRequestException("Remove this property's units before deleting it.");
    await this.tenant.getRepository(Property).softDelete(id);
    return { id, deleted: true };
  }

  // ---- Units ----
  listUnits(propertyId?: string): Promise<Unit[]> {
    const repo = this.tenant.getRepository(Unit);
    return repo.find({ where: propertyId ? { propertyId } : {}, order: { label: 'ASC' } });
  }

  /**
   * Paged units.
   *
   * A SEPARATE method rather than a `limit` argument on `listUnits`, because
   * that one feeds several dropdowns and changing its return shape would break
   * them silently. Callers that want a page ask for one; everyone else is
   * unaffected.
   *
   * Worth knowing: at 500 units those dropdowns are themselves a problem — a
   * 500-option select is not usable. Paging the tables is the fix for the thing
   * that was actually unusable; the selects need a search box, which is a
   * different job.
   */
  async listUnitsPaged(
    opts: { propertyId?: string; limit?: number; offset?: number },
  ): Promise<{ rows: Unit[]; total: number; limit: number; offset: number }> {
    const repo = this.tenant.getRepository(Unit);
    const limit = Math.min(Math.max(Number(opts?.limit) || 50, 1), 200);
    const offset = Math.max(Number(opts?.offset) || 0, 0);
    const [rows, total] = await repo.findAndCount({
      where: opts?.propertyId ? { propertyId: opts.propertyId } : {},
      order: { label: 'ASC' },
      take: limit,
      skip: offset,
    });
    return { rows, total, limit, offset };
  }

  /** Reject a unit label that already exists in the same property (case-insensitive). */
  private async assertUniqueLabel(propertyId: string, label: string, excludeId?: string): Promise<void> {
    const qb = this.tenant.getRepository(Unit).createQueryBuilder('u')
      .where('u.property_id = :propertyId', { propertyId })
      .andWhere('lower(trim(u.label)) = lower(trim(:label))', { label })
      .andWhere('u.deleted_at IS NULL');
    if (excludeId) qb.andWhere('u.id <> :excludeId', { excludeId });
    if (await qb.getExists()) {
      throw new ConflictException(`A unit called "${label.trim()}" already exists in this property.`);
    }
  }

  async createUnit(data: Partial<Unit>): Promise<Unit> {
    const repo = this.tenant.getRepository(Unit);
    const label = (data.label ?? '').trim();
    if (!label) throw new BadRequestException('A unit label is required.');
    if (!data.propertyId) throw new BadRequestException('A property is required.');
    await this.assertUniqueLabel(data.propertyId, label);
    return repo.save(repo.create({
      ...data,
      label,
      vendorId: this.tenant.vendorId ?? undefined,
      status: (data.status as UnitStatus) ?? 'vacant',
    }));
  }

  async updateUnit(id: string, data: Partial<Unit>): Promise<Unit> {
    const repo = this.tenant.getRepository(Unit);
    const u = await repo.findOne({ where: { id } });
    if (!u) throw new NotFoundException('Unit not found');
    if (data.label !== undefined) {
      const label = data.label.trim();
      if (!label) throw new BadRequestException('A unit label is required.');
      await this.assertUniqueLabel(u.propertyId, label, id);
      u.label = label;
    }
    if (data.status !== undefined) u.status = data.status as UnitStatus;
    if (data.marketRent !== undefined) u.marketRent = data.marketRent;
    if (data.bedrooms !== undefined) u.bedrooms = data.bedrooms;
    if (data.bathrooms !== undefined) u.bathrooms = data.bathrooms;
    if (data.sizeSqm !== undefined) u.sizeSqm = data.sizeSqm;
    // VAT use of this unit: true commercial, false residential, null = as the building.
    const uc = (data.attributes as { commercial?: unknown } | undefined)?.commercial;
    if (uc !== undefined) {
      const { commercial: _drop, ...rest } = (u.attributes ?? {}) as Record<string, unknown>;
      u.attributes = uc === true || uc === false ? { ...rest, commercial: uc } : rest;
    }
    return repo.save(u);
  }

  async removeUnit(id: string): Promise<{ id: string; deleted: true }> {
    const active = await this.tenant.getManager().query(
      `SELECT 1 FROM leases WHERE unit_id = $1 AND status = 'active' AND deleted_at IS NULL LIMIT 1`,
      [id],
    );
    if (active.length) throw new BadRequestException('This unit has an active lease; end it before deleting.');
    await this.tenant.getRepository(Unit).softDelete(id);
    return { id, deleted: true };
  }

  /** Transition a unit's status (e.g. vacant -> occupied on lease approval). */
  async setUnitStatus(unitId: string, status: UnitStatus): Promise<Unit> {
    const repo = this.tenant.getRepository(Unit);
    const unit = await repo.findOne({ where: { id: unitId } });
    if (!unit) throw new NotFoundException('Unit not found');
    unit.status = status;
    return repo.save(unit);
  }

}
