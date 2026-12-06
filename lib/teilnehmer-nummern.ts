// Vergabe der Teilnehmernummern — fuer die Online-Anmeldung und fuer
// Teilnehmer, die der Verein von Hand anlegt. Nur serverseitig verwenden.

import { getSupabase } from '@/lib/supabase';

// Laufende Teilnehmernummer — zugleich die Referenznummer in der
// Bestaetigungsmail und am Einlass. Eine Anmeldung mit mehreren Personen
// belegt einen zusammenhaengenden Block: teilnehmer_nr ist die erste,
// teilnehmer_nr_bis die letzte Nummer.
export interface Nummernblock {
  id: string;
  created_at: string;
  von: number;
  bis: number;
}

export async function vergebeneNummern(formId: string): Promise<Nummernblock[] | null> {
  const { data, error } = await getSupabase()
    .from('form_submissions')
    .select('id, created_at, nr:data->>teilnehmer_nr, bis:data->>teilnehmer_nr_bis')
    .eq('form_id', formId)
    .limit(5000);

  if (error || !data) return null;

  // Die Nummern liegen als Text im JSON, deshalb wird hier gerechnet und
  // nicht von der Datenbank sortiert ("99" > "207" als Text).
  const blocks: Nummernblock[] = [];
  for (const zeile of data as Array<{ id: string; created_at: string; nr: string | null; bis: string | null }>) {
    const von = Number(zeile.nr);
    if (!zeile.nr || !Number.isFinite(von)) continue;
    const bis = Number(zeile.bis);
    blocks.push({ id: zeile.id, created_at: zeile.created_at, von, bis: zeile.bis && bis > von ? bis : von });
  }
  return blocks;
}

// Erste freie Nummer. Nummeriert wird, wenn das Formular schon Nummern hat
// oder zu einer Veranstaltung gehoert (startIfNone) — sonst bekaeme jedes
// Formular ungefragt Nummern. 0 heisst: keine Nummer.
export function naechsteNummer(blocks: Nummernblock[] | null, startIfNone: boolean): number {
  if (!blocks) return 0;
  const hoechste = blocks.reduce((max, b) => Math.max(max, b.bis), 0);
  return hoechste || startIfNone ? hoechste + 1 : 0;
}

export function mitNummern(data: Record<string, string | boolean>, von: number, persons: number) {
  const next: Record<string, string | boolean> = { ...data, teilnehmer_nr: String(von) };
  if (persons > 1) next.teilnehmer_nr_bis = String(von + persons - 1);
  else delete next.teilnehmer_nr_bis;
  return next;
}

// Zwei gleichzeitige Anmeldungen koennen dieselben Nummern ziehen. Die
// fruehere behaelt sie, die spaetere bekommt den naechsten freien Block —
// sonst faende der Einlass unter einer Nummer zwei Anmeldungen.
export async function nummernEindeutigMachen(
  formId: string,
  id: string,
  von: number,
  persons: number,
  data: Record<string, string | boolean>,
): Promise<number> {
  let current = von;
  for (let versuch = 0; versuch < 3; versuch++) {
    const blocks = await vergebeneNummern(formId);
    const mine = blocks?.find((b) => b.id === id);
    if (!blocks || !mine) return current;

    const kollision = blocks.some(
      (b) =>
        b.id !== id &&
        b.von <= mine.bis &&
        b.bis >= mine.von &&
        (b.created_at < mine.created_at || (b.created_at === mine.created_at && b.id < id)),
    );
    if (!kollision) return current;

    current = naechsteNummer(blocks.filter((b) => b.id !== id), true);
    await getSupabase()
      .from('form_submissions')
      .update({ data: mitNummern(data, current, persons) })
      .eq('id', id);
  }
  return current;
}
