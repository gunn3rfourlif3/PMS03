import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ReportingService } from './reporting.service';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';

/**
 * Reject anything that is not a real 'YYYY-MM-DD' rather than passing it on.
 * The shape check alone is not enough: `Date.parse('2026-02-29T00:00:00Z')`
 * rolls over to 1 March instead of failing, so an impossible date would be
 * accepted and quietly answer for a different day. Round-trip to catch it.
 */
function isIsoDate(v?: string): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

@Controller('reporting')
export class ReportingController {
  constructor(private readonly service: ReportingService) {}

  @Get('health')
  health(): { status: string } {
    return { status: this.service.ping() };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('rent-roll')
  rentRoll() {
    return this.service.rentRoll();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('arrears')
  arrears() {
    return this.service.arrearsAging();
  }

  /**
   * Per-unit portfolio state for the god's-eye view. RLS keeps it to the
   * caller's own agency. `?asOf=YYYY-MM-DD` fixes the date the state is judged
   * against, so a recorded scene replays identically.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('portfolio-state')
  portfolioState(@Query('asOf') asOf?: string) {
    return this.service.portfolioState(isIsoDate(asOf) ? asOf : undefined);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  /** Portfolio size, and the licenced ceiling where one exists. Read-only. */
  @Get('licence')
  licence() {
    return this.service.licenceState();
  }

  /**
   * Was unguarded: with no signed-in user the agency context was empty, RLS
   * hid every invoice, and it answered billed = collected = 0 to everyone —
   * the dashboard's collection figures included. It leaked nothing (RLS
   * fails closed) but showed every agency an empty month.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('collection/:period')
  collection(@Param('period') period: string) {
    return this.service.collectionSummary(period);
  }

  /**
   * Arrears by tenant: ?asAt=YYYY-MM-DD (default today, South Africa) and
   * ?basis=due|month. Staff area: Reports. Filtering by property, owner and
   * amount is done by the page, over the whole agency's list.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('tenant-arrears')
  tenantArrears(@Query('asAt') asAt?: string, @Query('basis') basis?: string) {
    const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
    const day = isIsoDate(asAt) && asAt! <= today ? asAt! : today;
    return this.service.tenantArrears(day, basis === 'month' ? 'month' : 'due');
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor_owner', 'property_manager')
  @Get('income/:period')
  income(@Param('period') period: string) {
    return this.service.incomeStatement(period);
  }
}
