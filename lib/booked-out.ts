// "Alle Plaetze sind reserviert": Ein Anmeldeformular, das zu einer
// Veranstaltung gehoert, schon Anmeldungen hat und vom Verein deaktiviert
// wurde. Ein Entwurf (noch nie aktiv, keine Anmeldungen) zaehlt nicht dazu.
// Nur serverseitig verwenden.

import { getSupabase } from '@/lib/supabase';

async function hasSubmissions(formId: string): Promise<boolean> {
  const { count } = await getSupabase()
    .from('form_submissions')
    .select('id', { count: 'exact', head: true })
    .eq('form_id', formId);
  return (count || 0) > 0;
}

/** Fuer den direkten Link zum Formular: deaktiviert, aber ausgebucht? */
export async function isBookedOutSlug(slug: string): Promise<boolean> {
  const { data: form } = await getSupabase()
    .from('forms')
    .select('id, is_active, event_id')
    .eq('slug', slug)
    .maybeSingle();
  if (!form || form.is_active || !form.event_id) return false;
  return hasSubmissions(form.id);
}

interface LinkedForm {
  id?: string;
  slug: string;
  is_active: boolean;
  closes_at: string | null;
  booked_out?: boolean;
}

/**
 * Setzt an den verknuepften Formularen einer Veranstaltung `booked_out` und
 * entfernt die Formular-ID wieder, bevor die Daten nach aussen gehen.
 */
export async function markBookedOut<T extends { registration_forms?: LinkedForm[] | null }>(
  events: T[],
): Promise<T[]> {
  for (const event of events) {
    // Je Formular: An einer Veranstaltung koennen mehrere Formulare haengen
    // (z. B. Anmeldung und Ehrung) — ein noch offenes aendert nichts daran,
    // dass die geschlossene Anmeldung ausgebucht ist.
    const forms = event.registration_forms || [];
    for (const form of forms) {
      form.booked_out = !form.is_active && form.id ? await hasSubmissions(form.id) : false;
      delete form.id;
    }
  }
  return events;
}
