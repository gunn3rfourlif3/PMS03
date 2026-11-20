import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { StaffService } from './staff.service';

/**
 * Users of an agency's back office. Managing them is the OWNER's alone:
 * `vendor_owner` only on every write. `me` is for any staff member, so the
 * menu can show what they may use.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get('me')
  @Roles('vendor_owner', 'property_manager')
  me() {
    return this.staff.me();
  }

  @Get()
  @Roles('vendor_owner')
  list() {
    return this.staff.list();
  }

  @Post()
  @Roles('vendor_owner')
  add(@Body() body: { name?: string; email?: string; permissions?: string[] }) {
    return this.staff.add(body ?? {});
  }

  @Patch(':id')
  @Roles('vendor_owner')
  setPermissions(@Param('id', ParseUUIDPipe) id: string, @Body() body: { permissions?: string[] }) {
    return this.staff.setPermissions(id, body?.permissions);
  }

  @Delete(':id')
  @Roles('vendor_owner')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.staff.remove(id);
  }
}
