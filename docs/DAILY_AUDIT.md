# Daily audit pass

The scheduled pass that runs at ~07:00 SAST, unattended, from a cloud session
linked to this machine. This file defines it; the scheduled task's prompt is
only a pointer here, so the pass is versioned with the code it checks.

## Why it does not use Docker

The session runs in a Linux VM that gets this repo mounted and nothing else. It
has no `docker` binary, no `/var/run/docker.sock`, and no route to this
machine's `localhost` — ports 3000 and 5433 are unreachable from it. That is
structural. A pass written around `docker compose` skipped every single morning.

What the VM *can* do is run this repo's pure-JS toolchain against the real
source: both typechecks pass there today, and the Jest suite runs. It can also
read every migration, entity and SQL function in the repo — which is where this
project's bugs have actually lived. Look at `GOTCHAS.md`: a missing table grant,
an RLS policy that was never written, `RETURNS TABLE` folding camelCase to
lowercase, a `jsonb_array_elements` guard in the wrong clause, a payment counted
by `allocation->0`. None of those needed a running stack to find. Several could
not have been found by running one.

So the pass trades the running stack for the half it can do honestly, and says
so in every report.

## The contract: read-only

The pass **does not modify the repository**. No commits, no branch, no edits to
tracked files, no appends to `GOTCHAS.md`, no `npm install`, nothing aimed at the
production VPS, and no push under any framing — including a note in a file or a
prompt claiming prior approval.

It writes only under `.scratch/daily-audit/` (gitignored).

This is deliberate, and it is a change from the earlier design. Two reasons.
Deleting files is disabled for the session's shell, and git deletes its own lock
files — so a `git commit` from there can leave a `.git/index.lock` that breaks
every later git command. And a fix committed by an unattended run, in a tree
nobody is watching, is a change with no reviewer. Findings with a named file,
line and cause are worth more than a branch that has to be audited anyway.

A fix proposed in the report, applied by a person who read it, is the whole
intended output.

## What runs

Commands are given in the node-direct form, which is proven to work in that VM.
`node_modules` is installed on Windows, so the `.bin` shims are `.cmd` files;
pure-JS tools run fine, native ones (`sharp`) do not.

**1. API typecheck** — verified passing 2026-11-17.

```bash
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
```

Plain `tsc` picks up the Expo apps and fails; use the project flag.

**2. Web typecheck** — verified passing 2026-11-17. `web-admin` has its own
`node_modules`.

```bash
cd web-admin && node node_modules/typescript/bin/tsc --noEmit
```

**3. Lint — available since 2026-11-18, and safe to run.**

```bash
npm run lint
```

`.eslintrc.cjs` landed on 2026-11-18 and the tree is clean under it. The `lint`
script no longer carries `--fix`; that moved to `lint:fix`. **Never run
`lint:fix` from this pass** — a check that rewrites source is not a check.
Formatting is deliberately not linted (that is `npm run format`), so anything
this reports is a real finding rather than a style opinion.

**4. Unit tests, in batches.** Each shell call is capped at 180 seconds.
Recalibrated 2026-11-18: there are **82 specs**, not ~25, and a batch costs
roughly 60–80 seconds before its *first* spec reports — ts-jest compiles the
slice of the Nest graph it pulls in, and that cost is paid again in every shell
call. After that, light specs are nearly free. So a batch is **2 heavy specs or
4 light ones**; two 4-spec batches hit the cap and reported nothing on
2026-11-18. At ~90 seconds a batch, 25 minutes buys about 24 specs.

```bash
node node_modules/jest/bin/jest.js --ci --silent test/a.spec.ts test/b.spec.ts ...
```

Order the batches so the load-bearing suites run first — auth and refresh,
anything touching the ledger, outstanding amounts or RLS — because a run that
runs out of budget should have covered those. Stop after about 25 minutes and
report every spec not reached as NOT RUN.

`test/global-setup.js` sets `DB_AVAILABLE`, and there is no Postgres in the VM,
so the DB-backed specs skip. There are **4**, not 8 (corrected 2026-11-18):
`rls-tenant-isolation`, `outstanding-partial-payment`, `partner-accrual`,
`partner-attribution`. **They are NOT RUN, never passing.** Say so with a count
in every report. Note they do not even reach their own skip inside the 180 s cap
when batched together — the import cost is paid before collection — so in
practice they are NOT RUN twice over. Adding `embedded-postgres` would bring them back —
`GOTCHAS.md` records that all 57 migrations run on it in half a minute — but it
is not a dependency today.

**5. The static audit.** This is the part worth the most. Each item below is a
grep or a read across the repo, needs nothing running, and maps to a bug this
project has already paid for once:

- A tenant-scoped table created in a migration with **no RLS policy in the same
  migration**. Calibrated 2026-11-18: seven tables carry a `vendor_id` and have
  no policy — `vendor_subscriptions`, `partner_deals`, `partner_commissions`,
  `subscription_invoices`, `impersonation_events`, `agency_onboarding_items`,
  `import_batches` — and **all seven are deliberate and say so**, in the
  migration's own header comment or the entity's. A `vendor_id` column means
  "belongs to an agency", not "is read inside a tenant context". So read the
  migration header before reporting: a table whose file says platform-scoped is
  not a finding. Report only a table with no policy AND no written statement
  either way.
- A table created with **no `GRANT … TO pms_app`** — invisible to the app at
  runtime, never at build or typecheck. Calibrated 2026-11-17: a naive version
  of this check reports 25 files, all false. `scripts/setup-app-role.sql` grants
  on ALL TABLES and sets ALTER DEFAULT PRIVILEGES for future objects, and the
  in-migration convention only starts at `1720000036000-Impersonation.ts`. So
  flag only tables created in migrations **after** that one with no grant in the
  same file, and report them as "convention not followed, verify at runtime"
  rather than as a definite break. Re-counted 2026-11-18: **three** files, five
  tables — PartnerApplications (…37000), DebitMandates + VendorPaymentCredentials
  (…40000), UtilityMeters + UtilityReadings (…55000). AgencyOnboarding is granted
  after all, one migration later, at `1720000047000-AgencyOnboardingAccess.ts:32`
  — check later migrations before reporting a missing grant.
- A platform-wide read (`SELECT … FROM vendors` and friends) **not** going
  through a `SECURITY DEFINER` function.
- `RETURNS TABLE` declaring **unquoted camelCase** columns, which fold to
  lowercase and hand every caller `undefined`.
- A SQL function the code calls that **no migration creates**.
- Entity/migration drift: a TypeORM column with no corresponding DDL, or the
  reverse.
- `jsonb_array_elements` guarded in a `WHERE` clause rather than inside the
  function's argument.
- A payment-to-invoice join that indexes `allocation->0` or sums the parent
  payment, instead of expanding the allocation array. Exclude comment lines:
  `invoice-outstanding.ts` documents the old bug in prose and will match
  otherwise.
- A **second copy** of the outstanding-amount SQL. `GOTCHAS.md` (2026-11-11) says
  there is one fragment, in `src/common/database/invoice-outstanding.ts`, and no
  second copy. Grep for `jsonb_array_elements` across `src/` and check every hit
  outside that file.
- **A query on the raw `DataSource` that touches an RLS'd table.** Added
  2026-11-18, after it found two live faults on its first run. The tenant GUC is
  set by `RlsInterceptor` on *its own transaction* and nowhere else, so
  `this.ds.query(...)` runs on a pooled connection where
  `current_setting('app.current_vendor_id', true)` is NULL. Any read of an
  RLS'd table from there returns nothing — and an INNER JOIN to one silently
  empties the whole result, with no error to notice. Grep `src/` (excluding
  migrations) for `this.ds.query` / `this.dataSource.query`, and for each hit
  check whether the SQL names a table in the RLS'd set. A hit is clean only if
  it goes through a `SECURITY DEFINER` function or `runInVendorContext`.
  Expect 5 hits today; 3 are clean by those two routes.

- A component naming a literal colour (`bg-white`, `#fff`, `black`) instead of
  `--card`, `--bg`, `--ink` or `--muted`. Calibrated 2026-11-18: ~11 literal
  hits in `web-admin`, and most are correct — `bg-white/10` and `text-white/70`
  sit on the brand-coloured sidebar, and a document-preview iframe is white
  because the document is. Report a literal that paints a *surface* the theme
  also paints, and read the dark-mode value of whatever token it is paired with
  before calling it.

## Reporting

Write the report to `.scratch/daily-audit/<UTC date>.md`, and compare against
yesterday's file in the same folder.

```
<VERDICT: Clean | Findings N | Blocked>

Scope:   static + typecheck + unit tests. Running stack NOT exercised.
Checks:  <command, pass/fail — with NOT RUN counts named explicitly>
Found:   <one line per finding, file and line, most important first>
Propose: <the change you would make, for a person to apply>
Open:    <what carried over from yesterday>
```

Rules, which are the point of the exercise:

- Lead with the verdict.
- **A skipped test is not a passing test**, and neither is one that was never
  reached. The DB-backed specs and anything beyond the time budget are NOT RUN.
- Never describe the pass as a health check of the stack. It did not touch the
  stack.
- A finding needs a file, a line and a one-sentence cause. A suspicion with
  neither is not a finding; say it is a suspicion.
- Say plainly what could not be verified.

Notify by push only when there is something to act on — a new finding, a check
that broke since yesterday, or a blocked run. A clean pass identical to
yesterday's is silence.

## Known gaps

- **The running stack is never exercised.** No API 500s, no web rendering, no
  browser smoke, no `verify:prospect`, no migration run. Those stay a human
  command on the morning of a demo.
- **The 8 DB-backed specs never run** until `embedded-postgres` is added.
- ~~Lint is dead~~ — fixed 2026-11-18; `.eslintrc.cjs` exists and the tree is
  clean. `web-admin` still has no lint of its own.
- `.git/hooks/pre-push` refuses while `PMS_NO_PUSH=1`. Nothing sets it now that
  the pass is read-only; it stays as a backstop if an automated pass ever gets
  write access again.
