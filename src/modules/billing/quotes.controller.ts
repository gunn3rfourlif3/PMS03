import { Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { htmlToPdf } from '@common/pdf/html-to-pdf';
import { QuoteInput, QuotesService } from './quotes.service';
import { loadQuoteDocument, renderInvoiceHtml } from './invoice-document';

/** Quotes to tenants. Staff area: Billing (staff/permissions.ts). */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('vendor_owner', 'property_manager')
@Controller('quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService, private readonly tenant: TenantContextService) {}

  @Get()
  list(@Query('status') status?: string, @Query('q') q?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.quotes.list({ status, q, limit: Number(limit), offset: Number(offset) });
  }

  @Post()
  create(@Body() body: QuoteInput) { return this.quotes.create(body); }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.get(id); }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: QuoteInput) { return this.quotes.update(id, body); }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.remove(id); }

  @Post(':id/send')
  send(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.send(id); }

  @Post(':id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.decide(id, 'accepted'); }

  @Post(':id/decline')
  decline(@Param('id', ParseUUIDPipe) id: string) { return this.quotes.decide(id, 'declined'); }

  @Post(':id/convert')
  convert(@Param('id', ParseUUIDPipe) id: string, @Body() body: { dueDate: string }) {
    return this.quotes.convert(id, String(body?.dueDate ?? ''));
  }

  @Get(':id/html')
  async html(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadQuoteDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Quote not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderInvoiceHtml(doc));
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadQuoteDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Quote not found');
    const pdf = await htmlToPdf(renderInvoiceHtml(doc));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${doc.number.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
    res.send(pdf);
  }
}
