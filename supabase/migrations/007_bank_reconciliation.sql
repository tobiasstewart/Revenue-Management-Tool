-- ============================================================
-- 007_bank_reconciliation.sql
-- Bank statements → credits → matched to commission statements.
--
--   bank_statements    one per uploaded bank export (file kept in the private
--                      `statements` bucket at {firm_id}/bank/{id}/{file})
--   bank_transactions  one per CREDIT on it (debits are never imported);
--                      provider identified from the description by a learnt
--                      bank_reference (or set by a person); status open | ignored
--                      (not revenue: transfers, interest, refunds…)
--   bank_matches       credit ↔ statement links. Usually one to one, but one
--                      credit can pay several statements and several credits
--                      can pay one statement (Macquarie: IDPS + Super credits
--                      for one remuneration report). A connected group of
--                      credits + statements reconciles when the totals agree
--                      (lib/bank.ts).
--   bank_references    learnt "description contains PATTERN → provider" rules,
--                      stored normalised (lib/bank.ts normaliseBankText)
--
-- Matching doesn't move money, so it is NOT month-locked; the statement's own
-- dates and deposit stay under the 006 lock.
-- ============================================================

CREATE TABLE IF NOT EXISTS bank_statements (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id        uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  account_name   text        NOT NULL,
  file_name      text,
  storage_path   text,
  period_start   date,
  period_end     date,
  credit_count   int         NOT NULL DEFAULT 0,
  credits_cents  bigint      NOT NULL DEFAULT 0,
  uploaded_by    uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS bank_statements_firm_idx ON bank_statements (firm_id, period_start);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id            uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  bank_statement_id  uuid        NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE,
  txn_date           date        NOT NULL,
  description        text        NOT NULL,
  amount_cents       bigint      NOT NULL CHECK (amount_cents > 0),
  provider_id        uuid        REFERENCES providers(id) ON DELETE SET NULL,
  provider_source    text        CHECK (provider_source IN ('rule','manual')),
  status             text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','ignored')),
  note               text,
  -- account | date | cents | normalised description | occurrence — so an
  -- overlapping export doesn't import the same credit twice.
  dedupe_key         text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bank_transactions_dedupe UNIQUE (firm_id, dedupe_key),
  CHECK ((provider_id IS NULL) = (provider_source IS NULL))
);
CREATE INDEX IF NOT EXISTS bank_transactions_firm_date_idx ON bank_transactions (firm_id, txn_date);
CREATE INDEX IF NOT EXISTS bank_transactions_statement_idx ON bank_transactions (bank_statement_id);
CREATE INDEX IF NOT EXISTS bank_transactions_provider_idx ON bank_transactions (provider_id);

CREATE TABLE IF NOT EXISTS bank_matches (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  bank_transaction_id  uuid        NOT NULL REFERENCES bank_transactions(id) ON DELETE CASCADE,
  statement_id         uuid        NOT NULL REFERENCES statements(id) ON DELETE CASCADE,
  source               text        NOT NULL CHECK (source IN ('auto','manual')),
  -- Why a group that doesn't balance was accepted (required by the app then).
  note                 text,
  matched_by           uuid        DEFAULT auth.uid() REFERENCES users(id) ON DELETE SET NULL,
  matched_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bank_matches_unique UNIQUE (bank_transaction_id, statement_id)
);
CREATE INDEX IF NOT EXISTS bank_matches_statement_idx ON bank_matches (statement_id);

CREATE TABLE IF NOT EXISTS bank_references (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      uuid        NOT NULL DEFAULT public.get_my_firm_id() REFERENCES firms(id) ON DELETE CASCADE,
  provider_id  uuid        NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  pattern      text        NOT NULL CHECK (length(pattern) >= 3),
  label        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bank_references_unique UNIQUE (firm_id, pattern)
);

-- ── Integrity triggers (FK checks bypass RLS) ───────────────

CREATE OR REPLACE FUNCTION public.bank_transactions_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_in_firm('public.bank_statements', NEW.bank_statement_id, NEW.firm_id);
  PERFORM public.assert_in_firm('public.providers', NEW.provider_id, NEW.firm_id);
  IF NEW.status = 'ignored' AND TG_OP = 'UPDATE' AND OLD.status <> 'ignored'
     AND EXISTS (SELECT 1 FROM public.bank_matches WHERE bank_transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'Unmatch this credit before ignoring it';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bank_transactions_before_write ON bank_transactions;
CREATE TRIGGER bank_transactions_before_write BEFORE INSERT OR UPDATE ON bank_transactions
  FOR EACH ROW EXECUTE FUNCTION public.bank_transactions_before_write();

CREATE OR REPLACE FUNCTION public.bank_matches_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_in_firm('public.bank_transactions', NEW.bank_transaction_id, NEW.firm_id);
  PERFORM public.assert_in_firm('public.statements', NEW.statement_id, NEW.firm_id);
  IF EXISTS (SELECT 1 FROM public.bank_transactions WHERE id = NEW.bank_transaction_id AND status = 'ignored') THEN
    RAISE EXCEPTION 'An ignored credit can''t be matched — un-ignore it first';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bank_matches_before_write ON bank_matches;
CREATE TRIGGER bank_matches_before_write BEFORE INSERT OR UPDATE ON bank_matches
  FOR EACH ROW EXECUTE FUNCTION public.bank_matches_before_write();

CREATE OR REPLACE FUNCTION public.bank_references_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_in_firm('public.providers', NEW.provider_id, NEW.firm_id);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bank_references_before_write ON bank_references;
CREATE TRIGGER bank_references_before_write BEFORE INSERT OR UPDATE ON bank_references
  FOR EACH ROW EXECUTE FUNCTION public.bank_references_before_write();

-- ── Row level security: any active firm member, own firm only ─

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_statements','bank_transactions','bank_matches','bank_references'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (firm_id = public.get_my_firm_id())', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO authenticated WITH CHECK (firm_id = public.get_my_firm_id())', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO authenticated USING (firm_id = public.get_my_firm_id()) WITH CHECK (firm_id = public.get_my_firm_id())', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO authenticated USING (firm_id = public.get_my_firm_id())', t || '_delete', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon', t);
  END LOOP;
END $$;
