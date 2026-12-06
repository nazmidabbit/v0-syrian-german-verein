-- Eintritt am Eingang (Barzahlung beim Scannen) und neue Feldtypen.
-- Einmal im Supabase SQL Editor ausfuehren. Mehrfaches Ausfuehren schadet nicht.

-- 1) Eintritt pro Person in Cent, 0 = kein Eintritt.
--    Die Zahlung selbst steht an der Anmeldung (form_submissions.data:
--    bezahlt_am, bezahlt_cents, bezahlt_personen, bezahlt_von).
ALTER TABLE public.forms
  ADD COLUMN IF NOT EXISTS entry_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (entry_fee_cents >= 0);

-- 2) Feldtypen "Mehrfachauswahl" und "Anzahl Personen"
--    (derselbe Inhalt wie form-field-types.sql)
ALTER TABLE public.form_fields DROP CONSTRAINT IF EXISTS form_fields_field_type_check;
ALTER TABLE public.form_fields ADD CONSTRAINT form_fields_field_type_check
  CHECK (
    field_type IN ('text','textarea','email','tel','date','number','select','multiselect','checkbox','persons','photo')
  );
