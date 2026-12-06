// Eintritt, der bar am Eingang kassiert wird: Preis pro Person steht am
// Formular (forms.entry_fee_cents), die Zahlung an der Anmeldung selbst
// (im JSON, damit sie ohne weitere Tabelle auskommt).
// Nur serverseitig verwenden.

import { getSupabase } from '@/lib/supabase';
import { MAX_PERSONS, personsOf } from '@/lib/forms';

// Schluessel im JSON der Anmeldung
export const PAID_AT = 'bezahlt_am';
export const PAID_CENTS = 'bezahlt_cents';
export const PAID_PERSONS = 'bezahlt_personen';
export const PAID_BY = 'bezahlt_von';
// Vom Verein von Hand angelegt und vom Eintritt befreit (Wert "ja")
export const FREE = 'eintritt_frei';

// 42703 (Postgres) bzw. PGRST204 (PostgREST): die Spalte gibt es noch nicht,
// weil supabase-migrations/entry-fee.sql nicht ausgefuehrt wurde
export const isMissingColumn = (code?: string) => code === '42703' || code === 'PGRST204';

// Preis pro Person in Cent; 0 = kein Eintritt (auch wenn die Spalte fehlt)
export async function getEntryFeeCents(formId: string): Promise<number> {
  const { data, error } = await getSupabase()
    .from('forms')
    .select('entry_fee_cents')
    .eq('id', formId)
    .maybeSingle();
  if (error || !data) return 0;
  const fee = Number((data as { entry_fee_cents?: number }).entry_fee_cents);
  return Number.isInteger(fee) && fee > 0 ? fee : 0;
}

export interface PaymentInfo {
  feeCents: number;
  // Vom Eintritt befreit — nichts zu kassieren
  free: boolean;
  // Angemeldete Personen
  persons: number;
  totalCents: number;
  paid: boolean;
  paidCents: number;
  paidPersons: number;
  paidAt: string;
}

// Personen einer Anmeldung: reservierter Nummernblock, sonst das Personen-Feld
export function personsOfSubmission(
  fields: { field_key: string; field_type: string }[],
  data: Record<string, unknown>,
): number {
  const von = Number(data.teilnehmer_nr);
  const bis = Number(data.teilnehmer_nr_bis);
  if (von && bis > von) return Math.min(bis - von + 1, MAX_PERSONS);
  return personsOf(fields, data);
}

export function paymentInfo(
  feeCents: number,
  fields: { field_key: string; field_type: string }[],
  data: Record<string, unknown>,
): PaymentInfo {
  const persons = personsOfSubmission(fields, data);
  const paidAt = typeof data[PAID_AT] === 'string' ? (data[PAID_AT] as string) : '';
  const free = data[FREE] === 'ja';
  return {
    feeCents,
    free,
    persons,
    totalCents: free ? 0 : feeCents * persons,
    paid: Boolean(paidAt),
    paidCents: Number(data[PAID_CENTS]) || 0,
    paidPersons: Number(data[PAID_PERSONS]) || 0,
    paidAt,
  };
}
