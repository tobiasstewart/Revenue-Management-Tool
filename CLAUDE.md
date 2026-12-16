# Hartmann Planning Practice Portal

A practice portal for a self-licensed financial advice business: running the business and meeting its AFSL obligations in one place. It started as the revenue management tool (now the "Revenue Management" heading); the other sidebar headings mirror the capitalised folders in the firm's SharePoint COMPLIANCE library (AML, Audits, CPD, Financials, FSG & Adviser Profiles, Procedures & Manuals, Projects, Registers, Strategy Text, Tech and Tools), each turned into app screens — registers as dashboards, Word documents as an in-app library, checklists as fillable forms.

PUBLIC REPO — LICENSED CONTENT STAYS OUT: github.com/tobiasstewart/Revenue-Management-Tool is public. Never commit the firm's document text, white-label compliance templates/procedures, Centrepoint Alliance strategy text (licensed), checklist wording taken from the firm's documents, or client data. That content lives only in the database — imported in-app by Toby (Word import) or seeded with SQL. The repo holds structure only.

Revenue tracking for Hartmann Planning's advice business. Same stack as the cashflow modelling tool: Next.js 15 (App Router, React 19) + Supabase (hosted, Sydney, project `sjgsoxgukazywswuynvb` "revenue-management-tool") + Tailwind 3, deployed on Vercel (`syd1`). Firm-scoped via RLS.

## The business rules (why the tool exists)

- Revenue arrives as (1) clients depositing straight into the bank (mostly upfront fees), (2) Ezidebit direct debits with a per-client report, (3) platforms / annuity / investment-bond providers (client fees from product cash accounts — one monthly deposit + an Excel statement) and insurers (commission, often weekly statements; upfront weekly, renewals monthly/yearly).
- Each statement line is matched to a client HOUSEHOLD → its ADVISER, and classified UPFRONT / ONGOING / ONE-OFF.
- ADVISER SPLIT: the adviser keeps 60% (firm default, `firm_settings.upfront_adviser_pct`; per-adviser override `advisers.upfront_split_pct`) of UPFRONT revenue; ONE-OFF uses `firm_settings.one_off_adviser_pct` (default 60 — unconfirmed business rule); ONGOING (ongoing fees, renewal/trail commission) is 0% — all to the business, which is reported by SHAREHOLDING (`shareholders`, dated; each month uses holdings in effect on its last day). Splits apply to the EX-GST amount.
- TWO REPORTING BASES on every report/dashboard: RECEIVED (`revenue_lines.received_date` — the day dollars hit the bank; advisers/shareholders are paid on this basis at the start of the following month) and GENERATED (`revenue_lines.generation_month` — the month the revenue was earned; tax/audit basis). Platform money received in September for August fees: received = Sep, generated = Aug. `providers.generation_offset_months` (platform/annuity/bond default −1, others 0) sets a statement's default revenue month; a mapped period column overrides per line.

## Data model (migrations 001–009)

```
firms ─ users (auth-linked, service-role writes) ─ user_invites (002: trigger creates the users row when an auth user with an invited email is CONFIRMED)
firm_settings (split %s; auto-created per firm)
advisers, shareholders            — writes ADMIN-ONLY (is_firm_admin())
households (adviser_id)           — client groups
providers (type, offset, import_mapping jsonb = saved column layout + learnt fee wording)
client_references                 — learnt matching keys: kind reference (account/policy no.) | name; NORMALISED (lib/matching.ts); provider_id NULL = any provider
statements                        — one per statement/deposit: received_date, generation_month (1st of month), deposit_amount_cents (incl GST, for reconciliation), storage_path ({firm_id}/{statement_id}/{file} in the private `statements` bucket)
revenue_lines                     — one per fee row: amount_cents EX GST + gst_cents, fee_type (NULL = needs review), household_id, adviser_id + adviser_split_pct SNAPSHOTS
statement_summaries               — security_invoker view of per-statement totals
adviser_references                — (005) learnt provider adviser codes/names → adviser (kind code | name, normalised, provider_id NULL = any). Provider-independent NAME rows are an adviser's "also appears on statements as" names (Toby Stewart ≡ Tobias Stewart), edited on the Advisers page
revenue_lines.raw_adviser_code/raw_adviser_name/adviser_source — the adviser the STATEMENT names wins: source 'statement' (import), 'household' (filled by trigger), 'manual' (set by a person)
providers.statement_frequency     — (006) weekly | fortnightly | monthly | quarterly | irregular; drives the month-end "missing statement" check
month_closes                      — (006) one row per close of a RECEIVED month: snapshot jsonb (lib/month-close.ts CloseSnapshot = payouts as paid), closed_by/at, notes; reopening sets reopened_at/by/reason and keeps the row. Closed = a row with reopened_at NULL (partial unique index). No direct writes: close_month(p_month, p_snapshot, p_notes) / reopen_month(p_month, p_reason) RPCs, admin-only
bank_statements                   — (007) one per uploaded bank export (account_name, period, file at {firm_id}/bank/{id}/{file} in the `statements` bucket)
bank_transactions                 — (007) one per CREDIT (debits never imported): txn_date, description, amount_cents (>0, incl GST), provider_id + provider_source rule|manual, status open|ignored ("not revenue", with note), dedupe_key UNIQUE per firm (account|date|cents|description|occurrence — overlapping exports skip what's in)
bank_matches                      — (007) credit ↔ statement links, many-to-many; connected links form a GROUP that reconciles when Σcredits = Σstatement totals incl GST (±2c per item). source auto|manual; note required by the app when a group doesn't balance. Ignored credits can't be matched (trigger)
bank_references                   — (007) learnt "normalised description CONTAINS pattern → provider" (longest wins; else a provider's name as whole words; client-direct never guessed by name). Seeded for Hartmann in the DB only (one rule names a client — never commit it)
```

PRACTICE PORTAL (009, applied 16 Dec 2026):
```
documents (+ document_versions, document_acks)  — in-app library per section (section = lib/nav.ts key, category = subfolder); body_html is SANITISED HTML from lib/docx-html.ts (red/highlighted Word text → <mark> = adviser guidance); originals at {firm_id}/docs/{id}/{file} in `statements`; trigger archives the old body on change; acks are per (document, version, user). Writes admin-only
form_templates / form_runs     — checklists & assessments (lib/forms.ts FormDefinition JSON; admins edit as plain text: # section, - item, [type], ? help, @ who · when). A run SNAPSHOTS the definition; answers jsonb {fieldId: {value, note, by, at}}
compliance_tasks               — the compliance calendar; completing a recurring task books the next (lib/calendar.ts); link must be an in-app path
breaches, complaints, conflicts, risks, benefits, aml_customers, suspicious_matters — registers; ref_no per firm (B-0001…) via register_before_write(); driven by lib/registers.ts configs (fields, list columns, alerts). Breach report_due_date = significant_date + 29 (30-day ASIC deadline); complaint IDR fields are ASIC numeric codes (idr_codes table, empty until loaded from the ASIC handbook); benefits escalation_required > $300 etc.; aml_customers next_review_date by risk (1/2/3 yrs); suspicious_matters ADMIN-ONLY (SMR due 3 business days, 24h if terrorism financing)
cpd_plans / cpd_activities     — per adviser per CPD year; area_hours jsonb (lib/cpd.ts: 40h/36h part-time, area minimums, +2h per specialist area, 70% approved, reading cap 4h, formal education cap 30h); certificates at {firm_id}/cpd/{id}/{file}
firm_settings + licensee/PI columns; advisers + profile/CPD columns (ar_number, authorisations[], specialist_areas[], provides_tax_advice, part_time, profile_reviewed_date)
```

MONTH-END LOCK (006): `statements_month_lock` / `revenue_lines_month_lock` triggers refuse, for a CLOSED received month, inserts, deletes, and changes to anything that alters payouts — statement dates/provider/deposit/status; line amount/GST/fee type/dates/statement, and adviser/split on NON-ongoing lines. Household matching and the adviser on ongoing lines stay editable (they don't move money). The lock skips `pg_trigger_depth() > 1` (cascades from an already-checked change, FK actions). `close_month` re-checks the hard blockers (no fee type; upfront/one-off without adviser) and finalises the month's statements before inserting the close row. Shareholder edits aren't locked — the close page compares live figures with the snapshot (`snapshotDrift`) and shows the snapshot as paid.

BANK RECONCILIATION (007): bank matching is NOT month-locked (it doesn't move money). Auto-match (lib/bank.ts `autoMatch`) only takes UNAMBIGUOUS answers within the same provider and ±21 days: 1 credit ↔ 1 statement (each the other's only candidate), then several credits → 1 statement (Macquarie IDPS + Super), then 1 credit → several statements (subset sums, pools ≤8). It runs after a bank upload, after a statement import (unless a credit was picked in the wizard), and from the Auto-match button. `syncStatementsFromBank` gives a statement paid by credits that pay nothing else the bank figures: deposit_amount_cents = credits' total, received_date = latest credit date ONLY within the same month; a cross-month difference is offered as "move statement to <month>" (also moves the revenue month if it was the provider default). Unlinking clears the deposit. A credit with no statement (client paying directly) becomes a one-line client-direct statement via `recordClientDeposit`. Month-end uses the bank groups for statement reconciliation and warns about the month's unmatched open credits.

The `revenue_lines_before_write` TRIGGER is the source of truth for line derivations — don't duplicate it in app code: provider_id/received_date always copied from the statement; generation_month truncated to the 1st; adviser comes from the statement when it names one (`adviser_source='statement'`); the household fills it only when the source is NULL/'household' — re-matching or unmatching a household never overrides a statement or manual adviser; match_status forced to unmatched without a household; `adviser_split_pct` recomputed only when fee_type or adviser changes (ongoing → 0, upfront → adviser override ?? firm, one_off → firm). So a household changing adviser or a split change never re-attributes revenue already matched. `statements_after_update` pushes received_date to all lines and generation_month to lines still on the OLD month. `assert_in_firm()` guards every cross-table reference (FK checks bypass RLS). Firm_id columns DEFAULT to `get_my_firm_id()` — app inserts omit firm_id.

Money is integer CENTS everywhere; dollars only at parse/format edges (`lib/money.ts`). Dates are ISO strings, never Date objects (`lib/periods.ts`; FY = Jul–Jun named by ending year, label "FY2026–27"; "today" is Sydney time).

## Code map

```
src/lib/                 PURE + unit-tested (src/lib/__tests__): money, periods, fee-type (classifier: one_off → upfront → ongoing keywords, conservative, provider mapping wins), matching (auto = learnt reference / learnt name / unique exact household name; partial token match is only a SUGGESTION), reports (totals, upfrontsOwed, shareholderDistribution), import/{csv,cells,mapping} (header detection incl. NO_HEADER_ROW, column guessing by header TEXT, GST handling, total-row skipping), import/formats (KNOWN provider layouts — see STATEMENT FORMATS), import/workbook + xlsx-normalise (server-side .xlsx/.csv → cells; shared by the parse route and tests), csv-export
src/lib/month-close.ts   PURE + tested: statementChecklist (expected vs received by frequency, reconciliation ±2c — against bank groups when matched), closeBlockers / closeWarnings (incl. unmatched bank credits), buildSnapshot, snapshotDrift
src/lib/bank.ts          PURE + tested: bank export reading (guessBankColumns: signed Amount or Credit/Debit; detectBankHeaderRow; parseBankRows keeps credits), dedupeKeys, identifyProvider, suggestPattern, autoMatch, suggestStatements/suggestCredits, matchGroups
src/lib/bank-data.ts     browser loaders/writers for the bank tables: linkGroup / unlinkGroup (+ syncStatementsFromBank), runAutoMatch(from, to), recordClientDeposit, bankReconciliationForMonth
src/lib/data.ts          browser loaders — fetchAll pages past PostgREST's 1000-row cap; loadLinesForPeriod(basis, period); loadClosedMonths
src/lib/line-actions.ts  updateLines (reads back trigger-derived fields), rememberMatch (learns a client_reference), rememberFeeType (learns provider wording), createHousehold
src/app/api/statements/parse  POST multipart → {sheets: [{name, rows}]} (lib/import/workbook: exceljs for .xlsx after normaliseXlsx, CSV parser; .xls refused with a save-as hint). Stores NOTHING — the browser saves under the user's session (RLS).
src/app/(app)/           bank (reconciliation for a month: credits to match with suggestions, provider choice + "remember", client deposit, not revenue, tick credits + statements → Match selected; statements with no credit; uploads; learnt rules) + bank/new (upload a bank export), dashboard (month + basis in the URL; default = last month, received), close (month-end: statements checklist → lines to resolve → adviser payouts → shareholder split → close with acknowledged warnings; closed months show the snapshot + reopen with reason; payouts CSV), statements (list / new = upload wizard / manual / [id] = editor + reconciliation), review (all unmatched/unclassified lines), reports (month/FY/custom × basis × group-by + CSV exports), households(/[id]), providers, advisers, settings
src/lib/nav.ts           sidebar headings (folder order) + items; activeHref picks the most specific item
src/lib/registers.ts     PURE: register configs (fields, groups, list columns, alerts, IDR CSV export) — the register screens are generic over these
src/lib/docx-html.ts     PURE: Word → safe HTML (JSZip + saxes), sanitizeHtml allowlist, stripGuidance (drops <mark> adviser guidance for "Copy client text")
src/lib/forms.ts, cpd.ts, documents.ts, licensee.ts, calendar.ts — PURE + tested helpers for those screens
src/components/compliance/  RegisterList/RegisterForm (+ registerFields), AttentionList (register summaries for /registers and /home), DocumentLibrary (+ bulk Word import, folder → categories), FormsHub
src/app/(app)/ portal routes: home (everything needing attention), calendar, registers(/[key](/[id])), aml/[key](/[id]), library/[section], documents/[id], forms/[section], forms/run/[id], forms/templates/[id], cpd(/[adviserId]), fsg (licensee + PI + adviser profiles), fsg/advisers/[id]
src/components/revenue/  LinesTable (the line editor: matching, fee type, adviser override, revenue month, bulk actions; matching with "remember" learns the key AND matches the same client's other lines in view; `closedMonths` makes payout fields read-only on lines received in a closed month), HouseholdPicker (search + inline create), StatementBankPanel (statement page: its bank credit(s) or likely ones), PeriodControls, ReportTables (shared by dashboard + reports so figures can't drift)
```

STATEMENT FORMATS: `lib/import/formats.ts` STATEMENT_FORMATS is the registry of layouts seen in real statements (Acenda, ClearView, TAL incl. Asteron, CFS/Avanteos ASF, Australian Unity ASF xlsx + Lifeplan bond CSV, Generation Life (headerless xlsx), Ezidebit (headerless CSV)); each is recognised by required headers or a row-content test and carries explicit columns, GST basis and provider fee codes (CFS A=ongoing/C=upfront, TAL RENEW/RC). The wizard's `startingMapping` order: provider's saved mapping if its columns fit AND it's the same `formatId` → recognised format (keeping fee wording the provider already taught) → guess from headers. Each format has a synthetic test in `__tests__/statement-formats.test.ts`; assumptions Toby hasn't confirmed are marked UNCONFIRMED in formats.ts. Gotchas: ClearView's `Comm_Type` says "Upfront" on RENEWAL rows — the fee type is `Trans_Type`; CFS "Transaction Gross Amount" isn't the fee (`Payment amount inc GST` is); Lifeplan "Transaction Amount" is $0 (`Payment` is) and its "Transaction Date" is years old; Australian Unity "Date Paid" is the payment date, not the fee month. exceljs returns NO sheets for workbooks storing `xl/worksheets/Sheet1.xml` (capital S — Australian Unity, Generation Life) and undercounts their columns; `normaliseXlsx` + the cell-count width in `parseXlsx` fix both. Insurers (e.g. Acenda CSV) carry Adviser number + Adviser name, split Client first/last name, "Commission paid excluding GST" + GST + Total, Statement date, a "Balance brought forward" footer (no ex-GST amount → skipped). `guessColumns` has per-field HEADER_EXCLUDE patterns (e.g. "Commission type" is never the amount, "Benefit Start Date" never the period, "Company name" never the client) — add a test in `__tests__/acenda-statement.test.ts`-style (synthetic rows, real headers — NEVER commit real client data) for each new provider format. Clawbacks arrive as negative upfront lines and reduce the adviser's share.

Upload flow: details → parse → map columns (pre-filled from the provider's saved mapping when its headers still exist, else guessed) → "Advisers on this statement" table (auto by learnt code/name or exact adviser name; choices saved to adviser_references) → fee-type value table → preview with matches + reconciliation + duplicate (same provider + received date) warning → import = insert statement, upload original file, insert lines in 500s, save mapping; any failure deletes the statement + file.

## Auth + security

- Middleware: `getUser()` (never `getSession()`) on every non-public request; unauthenticated → `/login?next=…`. Public: `/login`, `/auth/confirm`; `/api/auth/*` passthrough. The `(app)` layout shows "Account not set up" for a session with no `users` row (never invited / inactive).
- Accounts are INVITE-ONLY: insert a `user_invites` row (service role / SQL), then create the auth user (Supabase dashboard → Authentication → Add user, auto-confirm) — the trigger links it. No in-app user management yet.
- A login deleted and recreated with the same email (Toby did this on 15 Dec 2026) is RELINKED by the trigger (008) when no `users` row has that email any more; a deactivated user (`users.is_active = false`, row kept) is never relinked. So to remove someone for good: deactivate them, or delete their `user_invites` row along with their login.
- Password sign-in goes through `POST /api/auth/login` (server-side) so a throttle/MFA step can be added there.
- CSP: strict nonce policy (`lib/csp.ts`); root layout `force-dynamic`. File downloads use Supabase signed URLs (navigation, not fetch).
- NOT YET PORTED from the cashflow tool: TOTP MFA (aal2 + restrictive `require_mfa_aal2` RLS), login throttle, deactivation flow, admin user management. MFA should land before wide use — this data names clients and their fees.
- `npm audit --omit=dev`: one accepted MODERATE (minimatch ReDoS under exceljs → archiver; only reachable via glob patterns when WRITING zips — we only read workbooks). `uuid` and `postcss` are pinned via `overrides`; `npm audit fix` trips an npm "edgesOut" bug here — edit versions instead. vitest is pinned to 4.1.4 for the same npm bug.

## Deployment (Vercel)

- Team `hartmann-planning`, project `revenue-management-tool` (`prj_eSkXcF2qiq36C9UbmCjLt8GIxnRP`), production = `main` → https://revenue-management-tool-two.vercel.app (functions in `syd1`, Node 22.x). The project was created before the repo had code, so its framework preset had to be set to Next.js by hand — a build that ends "No Output Directory named 'public'" means the preset was lost.
- Env vars (all environments): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key). They are inlined at BUILD time — changing one needs a redeploy.
- Vercel Authentication protects preview and per-deployment URLs (team members only); the production domain is public and relies on the app's own login.

## Database workflow

- Single Supabase project (no separate dev DB yet). Migrations in `supabase/migrations/NNN_name.sql`; `migrate-prod.yml` runs `supabase db push` on pushes to main touching migrations (needs the `PROD_SUPABASE_DB_URL` secret).
- When applying a migration by hand via MCP `apply_migration`, re-file its history row to the file's version (`update supabase_migrations.schema_migrations set version = 'NNN', created_by = null where name = '...'`) or `db push` refuses to run. 001–005 are filed that way.
- A migration that creates a public table must enable RLS with firm-scoped policies.

## Testing

- `npm run typecheck`, `npm test` (vitest), and `npm run build` when adding/changing a route file.
- Next 15: page `params` are Promises (client pages use `useParams()`); pages using `useSearchParams()` need a `<Suspense>` wrapper.
- E2E was verified with Playwright against the live project using a throwaway firm + invited test user (created via SQL into auth.users/auth.identities), then deleted. Delete statements through the app (or Storage API) — storage.objects rows can't be deleted with SQL.

## Practice portal (15–16 Dec 2026)

Built on branch `business-portal`, merged to main 16 Dec 2026: sidebar restructure (Home, Compliance calendar, Revenue Management + the COMPLIANCE folder headings, Settings), registers, document library + Word import, checklists, CPD tracker, licensee/PI/adviser profiles, compliance calendar, home dashboard. Migration 009 applied 16 Dec 2026 by MCP + re-filed as '009'; 25 RLS/trigger checks passed in a rolled-back transaction (two throwaway firms, admin + staff). The screens were NOT clicked through signed in before release. Next: Toby imports the Word documents per heading (Import Word documents → pick the SharePoint folder), and the checklist templates (AFSL audit, adequate resourcing, PI adequacy, marketing, onboarding/offboarding, AML…) are seeded into form_templates by SQL — never committed. Not built yet: Financials analysis (needs bank DEBIT import + expense categories), projects/systems registers, IDR code list, MFA.

## Current status + next task (handoff, 8 Nov 2026)

Read this first when picking the project up in a new session.

**Live:** https://revenue-management-tool-two.vercel.app (Toby — toby@hartmannplanning.com.au — is the only login, admin). `main` = production; Toby has asked for changes to be merged to `main` once tested. Migrations 001–009 are applied (006 by MCP + re-filed, 8 Nov 2026; its locks were tested as Toby in a rolled-back transaction; 007 likewise on 15 Dec 2026 — 13 trigger/RLS checks passed, rolled back; 008 the same day — relink tested with throwaway auth users, rolled back). Toby's login was recreated on 15 Dec 2026 (new auth id); rows recording who created/uploaded/closed something before that show nobody. The Supabase advisor flags close_month/reopen_month as SECURITY DEFINER callable by signed-in users — intended (admin check inside), like get_my_firm_id/is_firm_admin.

**Data already loaded in the live DB (Hartmann Planning firm):**
- Advisers: Tim Hartmann (also "Timothy Hartmann"; Acenda SB1232660), Toby Stewart (also "Tobias Stewart"; Acenda SB8794087), Garth Bailo, Jayden Cooper. Former advisers Rachel Porter / Patrick Gardner were NOT created — their households were reassigned to Tim at Toby's request.
- 836 households from Toby's CRM export, named like "FIRSTNAME & FIRSTNAME SURNAME HOUSEHOLD" (Tim 714, Garth 58, Toby 42, Jayden 22). The matcher ignores the word HOUSEHOLD. Test records (Initial Client, Tester McTest, Cook Cook, Paul & Petra K, the Simpsons, Sample Gardner) were removed / not loaded.
- Providers: Hub24, Macquarie, CFS (platform, revenue month = month before received), Australian Unity, Generation Life (investment bond, month before), Ezidebit (direct debit), Acenda, ClearView, TAL, Zurich (insurer, same month), Client direct deposit. CFS/Australian Unity/Generation Life/ClearView/TAL/Zurich added 8 Nov 2026. NB "Client direct deposit" is set to "month before received" in the DB although it was seeded as same-month — flagged to Toby, unconfirmed whether deliberate.
- AIA (weekly), Resolution Life (fortnightly), Encompass (monthly) — insurers, same month — added 15 Dec 2026 for bank reconciliation. 9 bank_references seeded from the July 2026 bank export: ZAL ONEPATH → Zurich, AIA AUSTRALIA → AIA, LIFEPLAN → Australian Unity, HUB24 CUSTODIAL → Hub24, COL FIRST STATE → CFS, MAC WRAP → Macquarie, ENCOMPASS LIFE → Encompass, ACENDA → Acenda, and one client SMSF's payer name → Client direct deposit. Dry-run of that export: 33 of 38 credits identified; the other 5 are clients paying directly.
- Bank exports: Macquarie business cheque account, `Date, Description, Amount` (credits only in the July example), kept in `COMMISSION STATEMENTS/2026/<MONTH>/Bank Statement Macquarie/`.
- No shareholders yet; one ClearView statement uploaded by Toby (Nov 2026).

**Statement formats — DONE 8 Nov 2026 (September 2026 examples, kept in Toby's OneDrive `COMMISSION STATEMENTS/2026/SEPTEMBER/<provider>/`, never in the repo).** Every spreadsheet there is recognised and its totals tie to the matching PDF/RCTI to the cent. The per-provider "column → meaning" table was sent to Toby for confirmation; until he confirms, treat the UNCONFIRMED notes in formats.ts as open.

**Month-end close — BUILT 8 Nov 2026** (/close, migration 006). Provider frequencies set from the September folder: ClearView + Zurich weekly, Acenda fortnightly, Client direct deposit irregular, the rest monthly. Proposed follow-ups from the reports discussion, in Toby's order of interest: adviser statements (per-adviser PDF), missing/lost ongoing revenue alerts, recurring-revenue trend, household value, insurance book, GST/BAS + FY reports.

**Bank reconciliation — BUILT 15 Dec 2026** (/bank, migration 007). Not yet used by Toby with real data.

**NEXT:**
1. Toby to confirm the column table, especially GST basis for Australian Unity (both files), Ezidebit and TAL, RC = renewal, Generation Life ASF = ongoing, and the Ezidebit default fee type (left for review).
2. ZURICH: the weekly `90NP_/QT42_Commission_*.zip` files are password-protected (each holds one CSV) — need Toby to extract them (don't handle the password) before the format can be added.
3. ENCOMPASS: its folder holds a byte-identical copy of the Ezidebit transaction list + settlement PDF — ask Toby whether Encompass is a separate provider; not created.
4. Still unsupported (none of the September examples need them): separate amount columns per fee type on one row, old .xls, PDF-only statements. Ezidebit's CSV has no Result column — check how a FAILED debit appears before trusting it.

**Open business-rule questions for Toby (unanswered):** one-off fees use the 60% adviser split (assumed); splits are on the ex-GST amount (assumed); the business's 40% of upfronts goes to shareholders with ongoing revenue (assumed). Recommended before wider use: port MFA + login throttle from the cashflow tool.

**Local setup:** `npm install`; `cp .env.example .env.local` (the values in it are the real, public Supabase URL + publishable key); `npm run dev`. Checks: `npm run typecheck && npm test && npm run build`. Database changes go through `supabase/migrations/NNN_*.sql` (applied via the Supabase MCP `apply_migration` + re-filed version, or by the GitHub workflow on push to main).

## Colour scheme

Tailwind `brand` (#0D8585 teal; `brand-light` #E0F2F1), `accent` #2E75B6, `row` #F5F7FA, `negative` #DC2626, `page` #EEF2F7.
