import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '@modules/auth/jwt-auth.guard';
import { RolesGuard } from '@modules/auth/roles.guard';
import { Roles } from '@modules/auth/roles.decorator';
import { TenantContextService } from '@common/tenancy/tenant-context.service';
import { htmlToPdf } from '@common/pdf/html-to-pdf';
import { ManualReceiptInput, ReceiptsService } from './receipts.service';
import { loadReceiptDocument, renderReceiptHtml } from './receipt-document';

/** Receipts for money received. Staff area: Billing (staff/permissions.ts). */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('vendor_owner', 'property_manager')
@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService, private readonly tenant: TenantContextService) {}

  @Get()
  list(@Query('q') q?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.receipts.list({ q, limit: Number(limit), offset: Number(offset) });
  }

  /** Payments received that have no receipt yet. */
  @Get('unreceipted')
  unreceipted(@Query('limit') limit?: string) { return this.receipts.unreceipted(Number(limit)); }

  /** Make a receipt by hand: a document only, posts nothing. */
  @Post()
  async create(@Body() body: ManualReceiptInput & { email?: boolean }) {
    const r = await this.receipts.createManual(body);
    const emailed = body?.email ? (await this.receipts.send(r.id)).emailed : false;
    return { ...r, emailed };
  }

  /** The receipt for a payment; made on first ask, the same one after. */
  @Post('from-payment/:paymentId')
  async fromPayment(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() body: { email?: boolean }) {
    const r = await this.receipts.fromPayment(paymentId);
    const emailed = body?.email && r.created ? (await this.receipts.send(r.id)).emailed : false;
    return { ...r, emailed };
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.receipts.get(id); }

  @Post(':id/send')
  send(@Param('id', ParseUUIDPipe) id: string) { return this.receipts.send(id); }

  @Get(':id/html')
  async html(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadReceiptDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Receipt not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderReceiptHtml(doc));
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const doc = await loadReceiptDocument(this.tenant.getManager(), id);
    if (!doc) throw new NotFoundException('Receipt not found');
    const pdf = await htmlToPdf(renderReceiptHtml(doc));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${doc.number.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
    res.send(pdf);
  }
}
