import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { htmlToPdf } from '@common/pdf/html-to-pdf';
import { CreditNotesService } from './credit-notes.service';
import { loadCreditNoteDocument, renderCreditNoteHtml } from './credit-note-document';

/** Credit notes are made from their invoice (invoices/:id/credit-notes); these are their documents. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('vendor_owner', 'property_manager')
@Controller('credit-notes')
export class CreditNotesController {
  constructor(private readonly creditNotes: CreditNotesService, private readonly tenant: TenantContextService) {}

  @Get(':id/html')
  async html(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadCreditNoteDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Credit note not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderCreditNoteHtml(doc));
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const first = await this.tenant.getManager().query(
      `UPDATE credit_notes SET delivered_at = now() WHERE id = $1 AND delivered_at IS NULL RETURNING id`, [id],
    );
    const doc = await loadCreditNoteDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Credit note not found');
    if (first.length) doc.copy = false;
    const pdf = await htmlToPdf(renderCreditNoteHtml(doc));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${doc.number.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
    res.send(pdf);
  }

  @Post(':id/send')
  send(@Param('id', ParseUUIDPipe) id: string) { return this.creditNotes.send(id); }
}
