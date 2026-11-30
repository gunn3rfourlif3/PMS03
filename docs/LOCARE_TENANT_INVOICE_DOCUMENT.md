# Tenant invoice document — parked design

**Status: built 2026-11-30 (v1).** Approved look 2026-11-25. Code: `src/modules/billing/invoice-document.ts` (HTML), `src/common/pdf/html-to-pdf.ts` (PDF), `web-admin/app/invoices/` (list, once-off form, viewer). Sample:
`marketing/internal/midnight-masquerade-invoice-sample.pdf` (page 1 residential, page 2 the
same layout as a SARS tax invoice when VAT applies).

What it is: an A4 printable/PDF invoice per rent invoice, in the agency's branding — header,
billed-to / property / period, an amount-due panel with the payment reference, line items
(rent, utilities with usage × rate), totals with VAT or the residential exemption note, an
account summary, and how to pay.

## Needed before it can be built

1. **Sequential invoice numbers** (e.g. `MM-2026-000412`). Today's reference
   (`invoiceReference` in `invoice.service.ts`) is unique but not sequential; SARS expects a
   serial number on a tax invoice.
2. **Trust-account banking details in Settings**, for "How to pay". No field exists.
3. **One payment reference everywhere.** The bank-statement matcher recognises
   `payerReference(invoiceId)` (`RENT` + 8 chars, `src/providers/payment/stitch-refs.ts`). The
   invoice email quotes `INV-…`, which it does not — EFTs quoting the email's reference are not
   auto-matched. The document and the email must both print `payerReference`.
4. "Pay by" must list only what the deployment offers (on-site: EFT only).

Then: a printable page per invoice, PDF download, and the email's "View invoice" button.

## What v1 did with the list above

1. Done — `invoice-number.ts`, migration `1720000060000-InvoiceNumbers` (existing invoices numbered by creation order).
2. Done — Settings → Bank account for rent (`vendors.config.banking`, owner-only, records who changed it).
3. Done — the email and the document print `payerReference`; the statement matcher also accepts the invoice number.
4. EFT only, for every deployment. Card / instant-EFT links on the document are not built.

Not in v1: credit notes, pro-rata helper, late fees on once-off invoices, a Mandarin document, line-level usage × rate for utilities (the stored line has the amount only).
