-- ============================================================
-- 009_practice_portal.sql
-- The tool grows from revenue tracking into a practice portal for a
-- self-licensed advice business: the firm's compliance folders become app
-- sections, Word documents become in-app documents, checklists/assessments
-- become fill-in forms, and the Excel registers become tables.
--
--   documents            policies, procedures, plans, the FSG, strategy text…
--                        body kept as sanitised HTML (lib/docx-html.ts); the
--                        original file (if imported) in the private bucket at
--                        {firm_id}/docs/{id}/{file}
--   document_versions    the previous body/version each time either changes
--   document_acks        "I have read version X" per user
--   form_templates       checklist/assessment definitions (lib/forms.ts
--                        FormDefinition) — each firm's own wording, loaded as
--                        DATA, never committed (third-party white-label text)
--   form_runs            one filled-in checklist/assessment; snapshots the
--                        definition it was started from
--   compliance_tasks     the compliance calendar: one-off and recurring tasks
--
-- Content (document text, template wording) lives only in the database: the
-- repository is public and the firm's documents are licensed templates.
-- ============================================================

-- ── documents ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS documents (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id           uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  -- Sidebar heading (lib/nav.ts section key) and the folder within it.
  section           text        NOT NULL CHECK (section IN ('aml','audits','cpd','financials','fsg','procedures','projects','registers','strategy','tech')),
  category          text,
  title             text        NOT NULL,
  kind              text        NOT NULL DEFAULT 'policy'
                      CHECK (kind IN ('policy','procedure','plan','manual','guide','template','strategy','reference')),
  version           text,
  owner             text,
  effective_date    date,
  review_months     int         CHECK (review_months IS NULL OR review_months BETWEEN 1 AND 60),
  next_review_date  date,
  requires_ack      boolean     NOT NULL DEFAULT false,
  status            text        NOT NULL DEFAULT 'current' CHECK (status IN ('draft','current','archived')),
  body_html         text        NOT NULL DEFAULT '',
  source_file_name  text,
  storage_path      text,
  created_by        uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_firm_section_idx ON documents (firm_id, section, category);

CREATE TABLE IF NOT EXISTS document_versions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  document_id  uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version      text,
  title        text        NOT NULL,
  body_html    text        NOT NULL,
  changed_by   uuid        REFERENCES users(id) ON DELETE SET NULL,
  changed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_versions_doc_idx ON document_versions (document_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS document_acks (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id          uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  document_id      uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version          text        NOT NULL DEFAULT '',
  user_id          uuid        NOT NULL DEFAULT auth.uid() REFERENCES users(id) ON DELETE CASCADE,
  acknowledged_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_acks_unique UNIQUE (document_id, version, user_id)
);

-- Keep the previous text whenever the body or version changes; stamp updates.
CREATE OR REPLACE FUNCTION public.documents_before_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.body_html IS DISTINCT FROM OLD.body_html OR NEW.version IS DISTINCT FROM OLD.version THEN
    INSERT INTO public.document_versions (firm_id, document_id, version, title, body_html, changed_by, changed_at)
    VALUES (OLD.firm_id, OLD.id, OLD.version, OLD.title, OLD.body_html, OLD.updated_by, OLD.updated_at);
  END IF;
  NEW.firm_id := OLD.firm_id;
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS documents_before_update ON documents;
CREATE TRIGGER documents_before_update BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION public.documents_before_update();

CREATE OR REPLACE FUNCTION public.document_children_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM public.assert_in_firm('documents', NEW.document_id, NEW.firm_id);
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS document_versions_check ON document_versions;
CREATE TRIGGER document_versions_check BEFORE INSERT OR UPDATE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION public.document_children_check();
DROP TRIGGER IF EXISTS document_acks_check ON document_acks;
CREATE TRIGGER document_acks_check BEFORE INSERT OR UPDATE ON document_acks
  FOR EACH ROW EXECUTE FUNCTION public.document_children_check();

-- ── forms (checklists + assessments) ────────────────────────

CREATE TABLE IF NOT EXISTS form_templates (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  key          text        NOT NULL,
  section      text        NOT NULL CHECK (section IN ('aml','audits','cpd','financials','fsg','procedures','projects','registers','strategy','tech')),
  title        text        NOT NULL,
  description  text,
  kind         text        NOT NULL DEFAULT 'checklist' CHECK (kind IN ('checklist','assessment')),
  -- What a run is about: the firm as a whole, one adviser, or one client.
  subject      text        NOT NULL DEFAULT 'firm' CHECK (subject IN ('firm','adviser','client','other')),
  -- How often one is due: per_event (onboarding, a marketing piece…) or a cycle.
  frequency    text        NOT NULL DEFAULT 'per_event' CHECK (frequency IN ('per_event','monthly','quarterly','half_yearly','annual')),
  version      text,
  definition   jsonb       NOT NULL,
  source_document_id uuid  REFERENCES documents(id) ON DELETE SET NULL,
  is_active    boolean     NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form_templates_key UNIQUE (firm_id, key)
);

CREATE TABLE IF NOT EXISTS form_runs (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id           uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  template_id       uuid        NOT NULL REFERENCES form_templates(id) ON DELETE RESTRICT,
  template_version  text,
  -- The definition as it stood when the run started (template edits don't
  -- rewrite completed records).
  definition        jsonb       NOT NULL,
  title             text        NOT NULL,
  adviser_id        uuid        REFERENCES advisers(id) ON DELETE SET NULL,
  household_id      uuid        REFERENCES households(id) ON DELETE SET NULL,
  period_label      text,
  due_date          date,
  status            text        NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','complete')),
  answers           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  notes             text,
  started_by        uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  started_at        timestamptz NOT NULL DEFAULT now(),
  completed_by      uuid        REFERENCES users(id) ON DELETE SET NULL,
  completed_at      timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'complete') = (completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS form_runs_firm_template_idx ON form_runs (firm_id, template_id, started_at DESC);

CREATE OR REPLACE FUNCTION public.form_runs_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM public.assert_in_firm('form_templates', NEW.template_id, NEW.firm_id);
  PERFORM public.assert_in_firm('advisers', NEW.adviser_id, NEW.firm_id);
  PERFORM public.assert_in_firm('households', NEW.household_id, NEW.firm_id);
  IF TG_OP = 'UPDATE' THEN
    NEW.firm_id := OLD.firm_id;
    NEW.updated_at := now();
  END IF;
  IF NEW.status = 'complete' AND (TG_OP = 'INSERT' OR OLD.status <> 'complete') THEN
    NEW.completed_at := now();
    NEW.completed_by := auth.uid();
  ELSIF NEW.status <> 'complete' THEN
    NEW.completed_at := NULL;
    NEW.completed_by := NULL;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS form_runs_before_write ON form_runs;
CREATE TRIGGER form_runs_before_write BEFORE INSERT OR UPDATE ON form_runs
  FOR EACH ROW EXECUTE FUNCTION public.form_runs_before_write();

-- ── compliance calendar ─────────────────────────────────────

CREATE TABLE IF NOT EXISTS compliance_tasks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id       uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  section       text        CHECK (section IN ('aml','audits','cpd','financials','fsg','procedures','projects','registers','strategy','tech','revenue')),
  title         text        NOT NULL,
  details       text,
  due_date      date        NOT NULL,
  recurrence    text        NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','monthly','quarterly','half_yearly','annual')),
  assigned_to   uuid        REFERENCES users(id) ON DELETE SET NULL,
  -- Where the work is done (an in-app path such as /audits/forms/…).
  link          text        CHECK (link IS NULL OR link ~ '^/[^/\\]'),
  completed_at  timestamptz,
  completed_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  completion_note text,
  created_by    uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compliance_tasks_firm_due_idx ON compliance_tasks (firm_id, due_date) WHERE completed_at IS NULL;

CREATE OR REPLACE FUNCTION public.compliance_tasks_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.assigned_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.assigned_to AND firm_id = NEW.firm_id) THEN
    RAISE EXCEPTION 'That person is not in this firm' USING ERRCODE = '23503';
  END IF;
  IF TG_OP = 'UPDATE' THEN NEW.firm_id := OLD.firm_id; END IF;
  IF NEW.completed_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.completed_at IS NULL) THEN
    NEW.completed_by := auth.uid();
  ELSIF NEW.completed_at IS NULL THEN
    NEW.completed_by := NULL;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS compliance_tasks_before_write ON compliance_tasks;
CREATE TRIGGER compliance_tasks_before_write BEFORE INSERT OR UPDATE ON compliance_tasks
  FOR EACH ROW EXECUTE FUNCTION public.compliance_tasks_before_write();

-- ── registers ───────────────────────────────────────────────
-- One table per Excel register, columns as in the firm's workbooks (choice
-- lists in lib/registers.ts). ref_no is a per-firm running number shown as
-- B-0001 / C-0001 / … ; set on insert.

CREATE TABLE IF NOT EXISTS breaches (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id               uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no                int,
  reference             text,
  -- Licensee breach (no adviser) or an adviser's.
  adviser_id            uuid        REFERENCES advisers(id) ON DELETE SET NULL,
  household_id          uuid        REFERENCES households(id) ON DELETE SET NULL,
  complaint_id          uuid,
  aware_date            date        NOT NULL,
  law_reference         text,
  description           text        NOT NULL,
  reportable_situation  text,
  deemed_significant    text,
  financial_loss        text,
  loss_cents            bigint      CHECK (loss_cents IS NULL OR loss_cents >= 0),
  significant_date      date,
  -- s912DAA: report within 30 calendar days of knowing there are reasonable
  -- grounds to believe a reportable situation has arisen (the register's
  -- "+29" formula counts the day itself).
  report_due_date       date        GENERATED ALWAYS AS (significant_date + 29) STORED,
  first_instance_date   date,
  last_instance_date    date,
  investigation         text,
  aware_source          text,
  rectification         text,
  remediation           text,
  prevention            text,
  root_cause            text,
  asic_reported_date    date,
  asic_reference        text,
  status                text        NOT NULL DEFAULT 'investigating'
                          CHECK (status IN ('draft','submitted','investigating','remediating','investigation_complete','closed_reportable','closed_not_reportable','closed_incident')),
  closed_date           date,
  created_by            uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT breaches_ref UNIQUE (firm_id, ref_no)
);

CREATE TABLE IF NOT EXISTS complaints (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no               int,
  complainant          text        NOT NULL,
  household_id         uuid        REFERENCES households(id) ON DELETE SET NULL,
  adviser_id           uuid        REFERENCES advisers(id) ON DELETE SET NULL,
  summary              text        NOT NULL,
  received_date        date        NOT NULL,
  acknowledged_date    date,
  delay_notice_date    date,
  response_date        date,
  edr_id               text,
  edr_stage            text,
  edr_outcome          text,
  notes                text,
  breach_assessed      boolean     NOT NULL DEFAULT false,
  pi_notified          boolean     NOT NULL DEFAULT false,
  breach_id            uuid        REFERENCES breaches(id) ON DELETE SET NULL,
  -- ASIC IDR data (RG 271; reported 6-monthly as numeric codes).
  complainant_type     smallint    CHECK (complainant_type IN (1,2,3,9)),
  complainant_gender   smallint    CHECK (complainant_gender IN (1,2,3,9)),
  complainant_age      smallint    CHECK (complainant_age BETWEEN 1 AND 9),
  complainant_postcode text,
  status               text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  channel              smallint    CHECK (channel BETWEEN 1 AND 9),
  closed_date          date,
  days_open_override   int         CHECK (days_open_override IS NULL OR days_open_override >= 0),
  about_rep            smallint    CHECK (about_rep IN (1,2,9)),
  product_a            text,
  product_b            text,
  product_c            text,
  issue_a              text,
  issue_b              text,
  issue_c              text,
  outcome_a            smallint    CHECK (outcome_a BETWEEN 1 AND 8),
  outcome_b            smallint    CHECK (outcome_b BETWEEN 1 AND 8),
  outcome_c            smallint    CHECK (outcome_c BETWEEN 1 AND 8),
  compensation_dollars bigint      CHECK (compensation_dollars IS NULL OR compensation_dollars >= 0),
  compensation_unknown boolean     NOT NULL DEFAULT false,
  created_by           uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complaints_ref UNIQUE (firm_id, ref_no),
  CHECK (status = 'open' OR closed_date IS NOT NULL),
  CHECK (closed_date IS NULL OR closed_date >= received_date)
);
ALTER TABLE breaches DROP CONSTRAINT IF EXISTS breaches_complaint_fk;
ALTER TABLE breaches ADD CONSTRAINT breaches_complaint_fk FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS conflicts (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no                 int,
  parties                text        NOT NULL,
  adviser_id             uuid        REFERENCES advisers(id) ON DELETE SET NULL,
  status                 text        NOT NULL DEFAULT 'current' CHECK (status IN ('current','investigation','closed','not_conflict')),
  notified_date          date,
  occurred_date          date,
  identification_method  text,
  category               text,
  description            text        NOT NULL,
  management_type        text        CHECK (management_type IN ('avoid','control','disclose','na')),
  management_detail      text,
  assessment             text,
  closed_date            date,
  created_by             uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conflicts_ref UNIQUE (firm_id, ref_no)
);

CREATE TABLE IF NOT EXISTS risks (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id             uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no              int,
  date_added          date        NOT NULL DEFAULT current_date,
  risk                text        NOT NULL,
  owner               text,
  category            text,
  treatment_plan      text,
  inherent_rating     text        CHECK (inherent_rating IN ('low','medium','high')),
  residual_rating     text        CHECK (residual_rating IN ('low','medium','high')),
  -- 3 effective · 2 within tolerance, monitor · 1 ineffective, act
  appetite            smallint    CHECK (appetite IN (1,2,3)),
  last_reviewed_date  date,
  removed_date        date,
  comments            text,
  created_by          uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT risks_ref UNIQUE (firm_id, ref_no)
);

-- Non-monetary benefits (gifts, hospitality…) received by advisers — Pt 7.7A.
CREATE TABLE IF NOT EXISTS benefits (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no               int,
  adviser_id           uuid        NOT NULL REFERENCES advisers(id) ON DELETE RESTRICT,
  received_date        date        NOT NULL,
  provider             text        NOT NULL,
  benefit_type         text,
  description          text        NOT NULL,
  value_cents          bigint      NOT NULL CHECK (value_cents >= 0),
  frequent             boolean     NOT NULL DEFAULT false,
  travel               boolean     NOT NULL DEFAULT false,
  linked_to_advice     boolean     NOT NULL DEFAULT false,
  influence            text        NOT NULL DEFAULT 'N' CHECK (influence IN ('Y','N','Unsure')),
  -- The register's triggers: over $300, regular, travel/accommodation, linked
  -- to advice, or could reasonably influence (incl. unsure).
  escalation_required  boolean     GENERATED ALWAYS AS (
                         value_cents > 30000 OR frequent OR travel OR linked_to_advice OR influence <> 'N') STORED,
  escalation_reason    text,
  reported_date        date,
  outcome              text,
  notes                text,
  created_by           uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT benefits_ref UNIQUE (firm_id, ref_no)
);

-- ASIC IDR product/service and issue codes, editable per firm.
CREATE TABLE IF NOT EXISTS idr_codes (
  id       uuid  PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id  uuid  NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  kind     text  NOT NULL CHECK (kind IN ('product','issue')),
  code     text  NOT NULL,
  label    text  NOT NULL,
  CONSTRAINT idr_codes_unique UNIQUE (firm_id, kind, code)
);

-- Shared register trigger: firm checks on links, running number, timestamps.
CREATE OR REPLACE FUNCTION public.register_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE r jsonb := to_jsonb(NEW);
BEGIN
  IF r ? 'adviser_id' THEN PERFORM public.assert_in_firm('advisers', (r->>'adviser_id')::uuid, NEW.firm_id); END IF;
  IF r ? 'household_id' THEN PERFORM public.assert_in_firm('households', (r->>'household_id')::uuid, NEW.firm_id); END IF;
  IF r ? 'complaint_id' THEN PERFORM public.assert_in_firm('complaints', (r->>'complaint_id')::uuid, NEW.firm_id); END IF;
  IF r ? 'breach_id' THEN PERFORM public.assert_in_firm('breaches', (r->>'breach_id')::uuid, NEW.firm_id); END IF;
  IF r ? 'aml_customer_id' THEN PERFORM public.assert_in_firm('aml_customers', (r->>'aml_customer_id')::uuid, NEW.firm_id); END IF;
  IF TG_OP = 'INSERT' THEN
    -- Serialise numbering per firm + register.
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME || NEW.firm_id::text));
    EXECUTE format('SELECT coalesce(max(ref_no), 0) + 1 FROM %I WHERE firm_id = $1', TG_TABLE_NAME)
      INTO NEW.ref_no USING NEW.firm_id;
  ELSE
    NEW.firm_id := OLD.firm_id;
    NEW.ref_no := OLD.ref_no;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END; $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breaches','complaints','conflicts','risks','benefits'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_before_write', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION public.register_before_write()', t || '_before_write', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (firm_id, created_at DESC)', t || '_firm_idx', t);
  END LOOP;
END $$;

-- ── row level security ──────────────────────────────────────
-- Registers, form runs and tasks: any firm member records and edits them.
-- The document library and form templates are the licensee's approved
-- policies: readable by everyone in the firm, changed by admins only.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['breaches','complaints','conflicts','risks','benefits','form_runs','compliance_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_all', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO authenticated USING (firm_id = public.get_my_firm_id()) WITH CHECK (firm_id = public.get_my_firm_id())', t || '_all', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['documents','form_templates','idr_codes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (firm_id = public.get_my_firm_id())', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO authenticated USING (firm_id = public.get_my_firm_id() AND public.is_firm_admin()) WITH CHECK (firm_id = public.get_my_firm_id() AND public.is_firm_admin())', t || '_write', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
  END LOOP;
END $$;

-- Version history: written by the documents trigger (as the admin editing),
-- never changed afterwards.
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS document_versions_select ON document_versions;
DROP POLICY IF EXISTS document_versions_insert ON document_versions;
CREATE POLICY document_versions_select ON document_versions FOR SELECT TO authenticated USING (firm_id = public.get_my_firm_id());
CREATE POLICY document_versions_insert ON document_versions FOR INSERT TO authenticated
  WITH CHECK (firm_id = public.get_my_firm_id() AND public.is_firm_admin());
REVOKE UPDATE, DELETE ON document_versions FROM authenticated;
REVOKE ALL ON document_versions FROM anon;

-- Acknowledgements: everyone sees the firm's; each person records only their own.
ALTER TABLE document_acks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS document_acks_select ON document_acks;
DROP POLICY IF EXISTS document_acks_insert ON document_acks;
CREATE POLICY document_acks_select ON document_acks FOR SELECT TO authenticated USING (firm_id = public.get_my_firm_id());
CREATE POLICY document_acks_insert ON document_acks FOR INSERT TO authenticated
  WITH CHECK (firm_id = public.get_my_firm_id() AND user_id = auth.uid());
REVOKE UPDATE, DELETE ON document_acks FROM authenticated;
REVOKE ALL ON document_acks FROM anon;

-- ── licensee details + adviser profiles ─────────────────────
-- What the FSG, adviser profiles and audit checklist repeat everywhere.

ALTER TABLE firm_settings
  ADD COLUMN IF NOT EXISTS licensee_name      text,
  ADD COLUMN IF NOT EXISTS abn                text,
  ADD COLUMN IF NOT EXISTS afsl_number        text,
  ADD COLUMN IF NOT EXISTS afca_member_number text,
  ADD COLUMN IF NOT EXISTS address            text,
  ADD COLUMN IF NOT EXISTS phone              text,
  ADD COLUMN IF NOT EXISTS email              text,
  ADD COLUMN IF NOT EXISTS website            text,
  ADD COLUMN IF NOT EXISTS pi_insurer         text,
  ADD COLUMN IF NOT EXISTS pi_policy_number   text,
  ADD COLUMN IF NOT EXISTS pi_period_from     date,
  ADD COLUMN IF NOT EXISTS pi_period_to       date,
  ADD COLUMN IF NOT EXISTS pi_limit_cents     bigint,
  ADD COLUMN IF NOT EXISTS pi_excess_cents    bigint,
  ADD COLUMN IF NOT EXISTS pi_retro_date      date,
  ADD COLUMN IF NOT EXISTS financial_year_end text NOT NULL DEFAULT '06-30';

ALTER TABLE advisers
  ADD COLUMN IF NOT EXISTS ar_number             text,
  ADD COLUMN IF NOT EXISTS role_title            text,
  ADD COLUMN IF NOT EXISTS phone                 text,
  ADD COLUMN IF NOT EXISTS qualifications        text,
  ADD COLUMN IF NOT EXISTS about                 text,
  ADD COLUMN IF NOT EXISTS authorisations        text[] NOT NULL DEFAULT '{}',
  -- CPD: +2 hours per specialist area; tax (financial) advice adds a 5-hour minimum.
  ADD COLUMN IF NOT EXISTS specialist_areas      text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS provides_tax_advice   boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS part_time             boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS remuneration          text,
  ADD COLUMN IF NOT EXISTS profile_reviewed_date date;

-- ── CPD ─────────────────────────────────────────────────────
-- One plan per adviser per CPD year (each adviser's year can start on a
-- different date); activities carry hours split by CPD area (lib/cpd.ts).

CREATE TABLE IF NOT EXISTS cpd_plans (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id          uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  adviser_id       uuid        NOT NULL REFERENCES advisers(id) ON DELETE CASCADE,
  year_start       date        NOT NULL,
  year_end         date        NOT NULL,
  target_hours     numeric(5,2) NOT NULL DEFAULT 40 CHECK (target_hours > 0),
  -- {area: hours} overriding the policy minimums (never below them — lib/cpd.ts).
  area_targets     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  development_notes text,
  agreed_date      date,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (year_end > year_start),
  CONSTRAINT cpd_plans_unique UNIQUE (adviser_id, year_start)
);

CREATE TABLE IF NOT EXISTS cpd_activities (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id        uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  adviser_id     uuid        NOT NULL REFERENCES advisers(id) ON DELETE CASCADE,
  activity_date  date        NOT NULL,
  end_date       date,
  title          text        NOT NULL,
  provider       text,
  activity_type  text        NOT NULL DEFAULT 'event'
                   CHECK (activity_type IN ('event','webinar','formal_education','online','reading','other')),
  accreditation  text,
  -- Licensee-approved (policy: at least 70% of the hours).
  approved       boolean     NOT NULL DEFAULT true,
  -- {technical, client_care, regulatory, ethics, tax, general}: hours, plus
  -- "specialist:<area>" keys for hours toward a specialist area (lib/cpd.ts)
  area_hours     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  hours          numeric(5,2) NOT NULL CHECK (hours > 0),
  file_name      text,
  storage_path   text,
  notes          text,
  created_by     uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= activity_date)
);
CREATE INDEX IF NOT EXISTS cpd_activities_adviser_idx ON cpd_activities (adviser_id, activity_date);

CREATE OR REPLACE FUNCTION public.cpd_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM public.assert_in_firm('advisers', NEW.adviser_id, NEW.firm_id);
  IF TG_OP = 'UPDATE' THEN NEW.firm_id := OLD.firm_id; END IF;
  IF TG_TABLE_NAME = 'cpd_plans' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS cpd_plans_before_write ON cpd_plans;
CREATE TRIGGER cpd_plans_before_write BEFORE INSERT OR UPDATE ON cpd_plans FOR EACH ROW EXECUTE FUNCTION public.cpd_before_write();
DROP TRIGGER IF EXISTS cpd_activities_before_write ON cpd_activities;
CREATE TRIGGER cpd_activities_before_write BEFORE INSERT OR UPDATE ON cpd_activities FOR EACH ROW EXECUTE FUNCTION public.cpd_before_write();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cpd_plans','cpd_activities'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_all', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO authenticated USING (firm_id = public.get_my_firm_id()) WITH CHECK (firm_id = public.get_my_firm_id())', t || '_all', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
  END LOOP;
END $$;

-- ── AML/CTF ─────────────────────────────────────────────────
-- Customer due diligence record per customer (ongoing CDD cadence by risk:
-- high 1 year, medium 2, low 3) and the suspicious matter register (every
-- concern, reported or not — restricted to admins, the program's
-- "Compliance Officer and authorised persons").

CREATE TABLE IF NOT EXISTS aml_customers (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no               int,
  customer_name        text        NOT NULL,
  household_id         uuid        REFERENCES households(id) ON DELETE SET NULL,
  adviser_id           uuid        REFERENCES advisers(id) ON DELETE SET NULL,
  customer_type        text        NOT NULL DEFAULT 'individual' CHECK (customer_type IN ('individual','company','trust','smsf','other')),
  designated_services  text,
  id_verified_date     date,
  verification_method  text,
  beneficial_owners    text,
  source_of_funds      text,
  risk_rating          text        CHECK (risk_rating IN ('low','medium','high')),
  pep                  boolean     NOT NULL DEFAULT false,
  sanctions_flag       boolean     NOT NULL DEFAULT false,
  edd_required         boolean     GENERATED ALWAYS AS (risk_rating = 'high' OR pep OR sanctions_flag) STORED,
  edd_approved_date    date,
  edd_notes            text,
  last_review_date     date,
  next_review_date     date        GENERATED ALWAYS AS ((coalesce(last_review_date, id_verified_date) + CASE risk_rating
                                     WHEN 'high' THEN interval '1 year' WHEN 'medium' THEN interval '2 years' ELSE interval '3 years' END)::date) STORED,
  status               text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','declined','offboarded')),
  notes                text,
  created_by           uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aml_customers_ref UNIQUE (firm_id, ref_no)
);

CREATE TABLE IF NOT EXISTS suspicious_matters (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  ref_no               int,
  raised_date          date        NOT NULL,
  raised_by            text,
  customer             text        NOT NULL,
  aml_customer_id      uuid        REFERENCES aml_customers(id) ON DELETE SET NULL,
  description          text        NOT NULL,
  terrorism_financing  boolean     NOT NULL DEFAULT false,
  assessment           text,
  decision             text        NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','reported','not_reported')),
  decided_date         date,
  reported_date        date,
  austrac_reference    text,
  rationale            text,
  created_by           uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT suspicious_matters_ref UNIQUE (firm_id, ref_no)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['aml_customers','suspicious_matters'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_before_write', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION public.register_before_write()', t || '_before_write', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (firm_id, created_at DESC)', t || '_firm_idx', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS aml_customers_all ON aml_customers;
CREATE POLICY aml_customers_all ON aml_customers FOR ALL TO authenticated
  USING (firm_id = public.get_my_firm_id()) WITH CHECK (firm_id = public.get_my_firm_id());
DROP POLICY IF EXISTS suspicious_matters_all ON suspicious_matters;
CREATE POLICY suspicious_matters_all ON suspicious_matters FOR ALL TO authenticated
  USING (firm_id = public.get_my_firm_id() AND public.is_firm_admin())
  WITH CHECK (firm_id = public.get_my_firm_id() AND public.is_firm_admin());
