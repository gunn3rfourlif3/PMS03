import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { BankingSettings, InvoicingSettings, VatSettings, VatSettingsService } from './vat-settings.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('settings/vat')
export class VatSettingsController {
  constructor(private readonly vat: VatSettingsService) {}

  @Get()
  @Roles('vendor_owner', 'property_manager')
  get() {
    return this.vat.get();
  }

  /** Owner only: this changes what tenants are charged. */
  @Put()
  @Roles('vendor_owner')
  update(@Body() body: Partial<VatSettings>) {
    return this.vat.update(body);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('settings/invoicing')
export class InvoicingSettingsController {
  constructor(private readonly settings: VatSettingsService) {}

  @Get()
  @Roles('vendor_owner', 'property_manager')
  get() {
    return this.settings.getInvoicing();
  }

  /** Owner only: turning this on starts charging tenants for utilities. */
  @Put()
  @Roles('vendor_owner')
  update(@Body() body: Partial<InvoicingSettings> & { continueFrom?: number }) {
    return this.settings.updateInvoicing(body);
  }
}

/**
 * The account tenants pay into, printed on every invoice. Readable by staff
 * (they answer "where do I pay?"); changeable by the owner only — a changed
 * account number is how payment fraud starts, so the stored value records who
 * changed it and when.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('settings/banking')
export class BankingSettingsController {
  constructor(private readonly settings: VatSettingsService) {}

  @Get()
  @Roles('vendor_owner', 'property_manager')
  async get() {
    return { banking: await this.settings.getBanking() };
  }

  @Put()
  @Roles('vendor_owner')
  async update(@Body() body: Partial<BankingSettings>) {
    return { banking: await this.settings.updateBanking(body) };
  }
}
