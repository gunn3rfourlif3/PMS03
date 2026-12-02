# Locare — owner introduction email (draft)

Drafted 2026-10-13 for Vernon. **Not sent.** Companion list:
`jhb-owner-prospects-cleaned.csv`.

Audience: entities that **own and let their own property** — trusts, Pty Ltds,
CCs — not letting agencies. The audit-aftermath email in
`LOCARE_AUDIT_SEASON_PLAY.md` does not transfer: an owner with no trust account
has no trust audit, so the hook has to be something they actually lived through.

Structure follows the play: short, one link, one question, no attachment, clear
sender, working opt-out.

---

## Before this is sent — read

**The list's provenance is a municipal rates / utilities extract.** That is a
harder problem than the play's section 69 analysis, and it is not solved by
picking role mailboxes:

- **Purpose limitation (POPIA s15).** Personal information collected by a
  municipality to bill for rates and services may not be repurposed for direct
  marketing. This bites on `utilities@` and `info@` exactly as hard as on
  `thinus@`. The 8 role-based addresses on this list are **not** clean on this
  provenance.
- **"Do not buy lists"** is already a standing rule in the play. A third-party
  data extract is the same rule.
- **The play's footer line cannot be reused.** *"Sent to {agency}'s published
  business address"* would be false here — these addresses were not published
  by the entity. Either the footer states where the address actually came from,
  or the address is not used. Writing a false provenance line into a marketing
  email is worse than not sending.

**Recommendation:** do not send on this list. Use it as a *target* list — the
entity names are real and public via CIPC and the deeds office — and reach the
entity through an address it published itself, or by phone, or via the managing
agent openly. Ten minutes with the attorney already briefed on the trust-account
question (`LOCARE_DEBIT_ORDER_DESIGN.md` §7.2) before either route.

---

## Subject lines

Pick one. Both name the problem rather than the product.

1. `the gap between the council bill and what the tenants paid`
2. `your bulk meter says one thing, the submeters say another`

---

## Body

> Hello,
>
> The council meters your building and bills {entity}. You read the submeters,
> recover from the tenants, and the two numbers do not match. The difference is
> common areas, losses and leaks, and on most buildings nobody can say which
> without rebuilding a spreadsheet from scratch.
>
> I build Locare, property-management software for South African landlords and
> rental agencies. I am writing because the part I am building right now is
> exactly this: a reading per unit against the building's bulk meter, so the
> recovery gap is a number you can look at each month instead of a suspicion.
>
> Two honest things. It records and reports — it does not yet bill a tenant for
> a reading, and I am not going to pretend otherwise. And one agency is live on
> it today, which means I am choosing the next few carefully and whoever comes
> in now shapes how this works.
>
> If that gap is a number you have wanted and never had, I would rather show you
> the thing than send you a brochure.
>
> Worth twenty minutes?
>
> Vernon Venter
> Locare (Pty) Ltd · locare.co.za
>
> *{provenance line — see note above; must be true}. Reply "no thanks" and I
> will not contact you again.*

---

## Follow-up — one, about a week later, then stop

> Hello again,
>
> Following up once and then I will leave you alone.
>
> The specific thing worth twenty minutes: submeter readings per unit and the
> building's bulk reading in the same place, with the difference between them
> shown rather than calculated by hand. If you already have that, you genuinely
> do not need me and I would say so.
>
> Vernon
> Locare (Pty) Ltd · reply "no thanks" to be removed.

---

## What this draft deliberately does not claim

Checked against the repo so nothing here has to be walked back on a call:

- **Does not say Locare recovers or bills utilities.** Capture is record-only by
  decision (`LOCARE_UTILITIES_BUILD_PLAN.md`): no ledger posting, no invoice
  line. The email says "records and reports" and says so twice.
- **Does not imply the utilities module is finished.** It is a build plan dated
  2026-10-08. The email positions it as in progress, which is also the reason to
  talk to an owner now.
- **Does not mention the collection rail.** It has never processed a live
  payment (curriculum Module 1.6). An owner who needs debit orders in month one
  is a deal to delay — same as in the play.
- **No price, no rate, no figure.** Per the play and the assistant's rule.
- **"One agency is live"** is the honest answer from Module 6.2, stated upfront
  rather than waiting to be asked.
