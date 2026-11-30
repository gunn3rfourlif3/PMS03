import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { VAT_TYPES, VatType } from './invoice-calc';

interface ItemBody { code?: string; name?: string; description?: string; rate?: number | string; vatType?: string; active?: boolean }

/**
 * The agency's item list: what it charges for again and again, with a default
 * rate and VAT treatment, picked onto invoice and quote lines. Staff area:
 * Billing. Items are deactivated, never deleted — invoices name them.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('vendor_owner', 'property_manager')
@Controller('invoice-items')
export class InvoiceItemsController {
  constructor(private readonly tenant: TenantContextService) {}

  @Get()
  list(@Query('all') all?: string) {
    return this.tenant.getManager().query(
      `SELECT id, code, name, description, rate::float8 AS rate, vat_type AS "vatType", active
         FROM invoice_items ${all === '1' ? '' : 'WHERE active'}
        ORDER BY active DESC, lower(name)`,
    );
  }

  @Post()
  async create(@Body() body: ItemBody) {
    const v = check(body);
    const [row] = await this.tenant.getManager().query(
      `INSERT INTO invoice_items (vendor_id, code, name, description, rate, vat_type)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, code, name, description, rate::float8 AS rate, vat_type AS "vatType", active`,
      [this.tenant.vendorId, v.code, v.name, v.description, v.rate, v.vatType],
    );
    return row;
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: ItemBody) {
    const v = check(body);
    const rows = await this.tenant.getManager().query(
      `UPDATE invoice_items SET code = $2, name = $3, description = $4, rate = $5, vat_type = $6,
              active = COALESCE($7, active), updated_at = now()
        WHERE id = $1
        RETURNING id, code, name, description, rate::float8 AS rate, vat_type AS "vatType", active`,
      [id, v.code, v.name, v.description, v.rate, v.vatType, typeof body.active === 'boolean' ? body.active : null],
    );
    // node-postgres returns [rows, count] for UPDATE … RETURNING through TypeORM.
    const row = Array.isArray(rows[0]) ? rows[0][0] : rows[0];
    if (!row) throw new NotFoundException('Item not found');
    return row;
  }
}

function check(b: ItemBody): { code: string | null; name: string; description: string | null; rate: number; vatType: VatType } {
  const name = String(b?.name ?? '').trim().replace(/\s+/g, ' ');
  const code = String(b?.code ?? '').trim().slice(0, 40) || null;
  const description = String(b?.description ?? '').trim().slice(0, 200) || null;
  const rate = Number(String(b?.rate ?? '').replace(',', '.'));
  const vatType = (VAT_TYPES as readonly string[]).includes(String(b?.vatType)) ? (b!.vatType as VatType) : 'none';
  if (!name) throw new BadRequestException('Give the item a name.');
  if (name.length > 120) throw new BadRequestException('Keep the name under 120 characters.');
  if (!Number.isFinite(rate) || rate < 0 || Math.abs(Math.round(rate * 100) - rate * 100) > 1e-6) {
    throw new BadRequestException('The rate is an amount in rands and cents.');
  }
  return { code, name, description, rate, vatType };
}
