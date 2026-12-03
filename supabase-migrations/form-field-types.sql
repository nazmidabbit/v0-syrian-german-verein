-- Neue Feldtypen im Formular-Baukasten:
--   multiselect = Mehrfachauswahl (mehrere Optionen ankreuzbar)
--   persons     = Anzahl Personen (reserviert fortlaufende Nummern)
-- Einmal im Supabase SQL Editor ausfuehren. Mehrfaches Ausfuehren schadet nicht.

ALTER TABLE public.form_fields DROP CONSTRAINT IF EXISTS form_fields_field_type_check;
ALTER TABLE public.form_fields ADD CONSTRAINT form_fields_field_type_check
  CHECK (
    field_type IN ('text','textarea','email','tel','date','number','select','multiselect','checkbox','persons','photo')
  );
