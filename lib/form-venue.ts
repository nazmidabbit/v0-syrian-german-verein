// Ort und Uhrzeit der Veranstaltung, zu der ein Formular gehoert. Sie stehen
// am Formular (forms.venue, forms.event_time), das Datum kommt von der
// verknuepften Veranstaltung. Gezeigt werden sie unter dem QR-Code: auf dem
// Ausweis-Bild, in der Bestaetigungsmail und auf der Seite mit dem Einlass-Code.
// Nur serverseitig verwenden.

import { getSupabase } from '@/lib/supabase';

export interface EventWhere {
  /** Datum der Veranstaltung, z. B. "13.12.2026" — leer ohne Veranstaltung */
  date: string;
  /** Uhrzeit als freier Text, z. B. "17:00 Uhr" */
  time: string;
  /** Adresse der Veranstaltung */
  venue: string;
}

export const VENUE_MAX = 120;
export const EVENT_TIME_MAX = 60;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

// Fehlen die Spalten noch (supabase-migrations/event-venue.sql nicht
// ausgefuehrt), bleiben Ort und Zeit einfach leer.
export async function getEventWhere(formId: string): Promise<EventWhere> {
  const supabase = getSupabase();
  const where: EventWhere = { date: '', time: '', venue: '' };

  const { data: extra, error } = await supabase
    .from('forms')
    .select('venue, event_time')
    .eq('id', formId)
    .maybeSingle();
  if (!error && extra) {
    where.venue = text((extra as { venue?: unknown }).venue);
    where.time = text((extra as { event_time?: unknown }).event_time);
  }

  const { data: form } = await supabase.from('forms').select('event_id').eq('id', formId).maybeSingle();
  if (form?.event_id) {
    const { data: event } = await supabase.from('events').select('date').eq('id', form.event_id).maybeSingle();
    const iso = text(event?.date);
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (match) where.date = `${match[3]}.${match[2]}.${match[1]}`;
  }

  return where;
}

/** "13.12.2026 · 17:00 Uhr" — leer, wenn beides fehlt */
export function whenLine(where: Pick<EventWhere, 'date' | 'time'>): string {
  return [where.date, where.time].filter(Boolean).join(' · ');
}
