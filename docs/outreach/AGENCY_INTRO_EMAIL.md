# Locare — agency introduction email

Drafted 2026-10-13 from Vernon's own draft. **Not sent.** Companion lists:
`jhb-agencies-extracted.csv`, `jhb-not-agencies.csv`.

Vernon's structure and register are kept. What changed are the claims that the
repo does not support — each one listed at the bottom with its source.

---

## The email

> **Subject:** Locare — property management software for independent SA agencies
>
> Hi {Company} Team,
>
> I am reaching out from Locare (locare.co.za), a South African property
> management platform built for independent agencies — leasing, accounting and
> tenant communication in one place, under your own brand and domain.
>
> As {Company} manages a rental portfolio across {City}, you will know the
> administrative friction that comes with scaling: reconciling tenant payments by
> hand, recovering municipal utilities off a bulk council bill, and keeping a
> maintenance queue moving.
>
> What Locare does today:
>
> * **Double-entry ledger.** A ledger per landlord and per tenant deposit that
>   reconciles individually and in total, and exports on the day your auditor
>   asks for it — rather than being rebuilt from statements each time.
> * **Tenant app.** Your tenants pay rent, upload proof of payment, log a
>   maintenance job with a photo, sign documents and message your office
>   themselves.
> * **Whole-portfolio view.** Every unit's worst condition on one screen —
>   occupancy, arrears and open maintenance across the portfolio, filtered and
>   linkable.
> * **Municipal utilities.** A reading per unit against the building's bulk
>   meter, so the recovery gap — the bulk reading minus the sum of its submeters
>   — is a number you can look at each month. It records and reports; it does not
>   yet bill a tenant for a reading.
>
> Two things I would rather say upfront than have you find out on a call. One
> agency is live on Locare today, so I am choosing the next few carefully.
> And automatic collection is built and tested but has not yet processed a live
> payment — if you need working debit orders in month one, I am not your answer
> this quarter.
>
> If your rent run is still a bookkeeper and a bank statement, I would rather
> show you the thing than send you a brochure. Ten minutes with whoever owns
> operations?
>
> Vernon Venter
> Locare (Pty) Ltd · locare.co.za
>
> *{provenance line — must be true: say where this address came from}. Reply
> "no thanks" and I will not contact you again.*

---

## What changed from the draft, and why

Checked against the repo. Each of these would have been contradicted on a demo
call or in Module 1.6.

**1. "Automated Double-Entry Ledger … eliminate manual payment reconciliation"
→ rewritten.** The double-entry ledger is real. "Eliminate manual payment
reconciliation" is not: no live card or EFT payment has ever been processed
(`LOCARE_PARTNER_CURRICULUM.md` §1.6), so automatic reconciliation of tenant
payments is precisely the unproven part. The claim is now what the audit play
already claims defensibly — a ledger that reconciles and exports.

**2. "trust accounting requirements" → cut.** The trust-account question is
still open with an attorney (`LOCARE_DEBIT_ORDER_DESIGN.md` §7.2). Asserting
compliance with trust-accounting requirements to a prospect while that is
unresolved is the one claim here with real downside.

**3. "maintenance logging with photo and video attachments" → photo only.**
The curriculum documents "tenant logs a job with a photo" (§5.2). Video is not
documented anywhere. One word, but it is the kind of detail that gets tested
live in a demo.

**4. "lease expirations" in the dashboard bullet → cut.** `app/gods-eye/page.tsx`
surfaces `occupancyRate`, `arrears`/`arrearsOutstanding` and maintenance. No
lease-expiry signal is there. Put it back if it exists somewhere I did not look.

**5. "Utility Allocations … accurately split municipal bills, recover utility
costs, and track arrears automatically" → rewritten to the recovery gap.** This
was the furthest off. `LOCARE_UTILITIES_BUILD_PLAN.md` makes **record-only** a
standing decision — "no ledger posting, no invoice line" — and `app/utilities/`
bears that out: readings, bulk, submeter, `recoveryGap`, and no allocation,
invoice or recharge anywhere. It does not split bills, recover costs or track
arrears automatically. The honest version of this bullet is still a good one:
the recovery gap is the number an agency actually wants and cannot currently
see.

**6. The demo-video link → removed, needs a real destination.** Two problems.
`locare.co.za/demo` is not a video — `app/demo/page.tsx` is the on-site demo
console from `LOCARE_ONSITE_DEMO_BUILD_PLAN.md`, and it calls `notFound()`
outside a demo deployment profile, so a prospect clicking it gets the wrong page
or a 404. And the URL in the draft was wrapped in a `google.com/search?q=…`
redirect, which would not have worked regardless. Rendered videos exist under
`docs/video/out/` but I found nothing showing one is published at a public URL.
Put the real link in once there is one — the email is better with it.

**7. Added the honest-status paragraph.** Module 6.2 says give the honest answer
about how many agencies are live, and §1.6 says do not describe payment
collection as proven. Saying both upfront costs one short paragraph and prevents
the conversation where a prospect discovers it themselves.

**8. Added sender identification and an opt-out.** Non-negotiable in every send
per `LOCARE_AUDIT_SEASON_PLAY.md`: real name, real company, working opt-out,
honour an objection permanently, keep a suppression list.

**9. "Hi {Company} Team" kept deliberately.** A role-based greeting aimed at the
business rather than a named individual is the right side of the play's POPIA
reading. Keep it even where you know the person's name.

---

## Still Vernon's call

- **The provenance line.** These addresses came from a municipal rates /
  utilities extract, so the play's "sent to your published business address"
  line would be false. Either it states the real source or that address is not
  used. POPIA s15 purpose limitation applies to the role mailboxes here too, so
  this is not solved by preferring `info@`.
- **Three of nine are worth contacting** (`jhb-agencies-extracted.csv`): Weinprop,
  Boost Property, TS Property. Dipula and Indluplace are listed REITs and
  disqualify on size. Mmunka is an HOA managing agent — levies, not rental
  management. LMD and Lemao need their sector confirmed before contact.
- **Weinprop is the one to start with.** The same contact appears for two
  different owner entities, which is the only direct evidence of a managing
  agent acting for multiple owners anywhere in this list.
