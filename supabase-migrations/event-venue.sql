-- Ort und Uhrzeit der Veranstaltung am Formular.
-- Sie erscheinen unter dem QR-Code: auf dem Ausweis-Bild, in der
-- Bestaetigungsmail und auf der Seite mit dem Einlass-Code.
-- Einmal im SQL Editor von Supabase ausfuehren; mehrfaches Ausfuehren schadet nicht.

ALTER TABLE public.forms
  ADD COLUMN IF NOT EXISTS venue TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS event_time TEXT NOT NULL DEFAULT '';

-- PostgREST soll die neuen Spalten sofort kennen
NOTIFY pgrst, 'reload schema';
