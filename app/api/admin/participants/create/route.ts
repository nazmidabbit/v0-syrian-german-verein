import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';
import { MAX_PERSONS, personsField } from '@/lib/forms';
import { FREE } from '@/lib/entry-fee';
import { passKey } from '@/lib/form-token';
import { SITE_URL } from '@/lib/site';
import { vergebeneNummern, naechsteNummer, mitNummern, nummernEindeutigMachen } from '@/lib/teilnehmer-nummern';

export const dynamic = 'force-dynamic';

// Teilnehmer von Hand anlegen — fuer Gaeste, die sich nicht online anmelden
// (Ehrengaeste, Helfer, Anmeldung am Telefon).
// Mit "Eintritt frei" ist es eine Sondereinladung: eigene Einladungsnummer
// (E-1, E-2, …) und eigene Farbe. Ohne den Haken ist es ein normaler
// Teilnehmer mit normaler Teilnehmernummer, der am Eingang Eintritt zahlt.
// Hoechstzahl und Anmeldeschluss gelten hier bewusst nicht: der Verein
// entscheidet selbst, wen er zusaetzlich einlaedt.

const bodySchema = z
  .object({
    formId: z.string().uuid(),
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().max(100).optional().default(''),
    persons: z.number().int().min(1).max(MAX_PERSONS).optional().default(1),
    email: z.union([z.literal(''), z.string().trim().email().max(200)]).optional().default(''),
    free: z.boolean().optional().default(true),
    sendMail: z.boolean().optional().default(false),
  })
  .strict();

// Einladungsnummern des Formulars. Die Reihe ist getrennt von den
// Teilnehmernummern der Online-Anmeldung: E-1, E-2, … Eine Einladung fuer
// mehrere Personen belegt einen Block (E-42 bis E-45), wie bei den Tickets.
type Block = { id: string; von: number; bis: number };

async function einladungsBloecke(formId: string): Promise<{ bloecke: Block[]; hoechste: number }> {
  const { data } = await getSupabase()
    .from('form_submissions')
    .select('id, nr:data->>einladung_nr, bis:data->>einladung_nr_bis, alt:data->>einladung_nr_alt')
    .eq('form_id', formId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(5000);
  let hoechste = 0;
  const bloecke: Block[] = [];
  // einladung_nr_alt: frueher als Einladung gefuehrt, inzwischen normaler
  // Teilnehmer — die Nummer wird trotzdem nicht neu vergeben
  for (const zeile of (data || []) as Array<{ id: string; nr: string | null; bis: string | null; alt: string | null }>) {
    for (const wert of [zeile.nr, zeile.bis, zeile.alt]) {
      const nr = Number(wert);
      if (wert && Number.isFinite(nr) && nr > hoechste) hoechste = nr;
    }
    const von = Number(zeile.nr);
    if (zeile.nr && Number.isFinite(von)) {
      const bis = Number(zeile.bis);
      bloecke.push({ id: zeile.id, von, bis: zeile.bis && bis > von ? bis : von });
    }
  }
  return { bloecke, hoechste };
}

function mitEinladung(
  data: Record<string, string | boolean>,
  von: number,
  persons: number,
): Record<string, string | boolean> {
  const next: Record<string, string | boolean> = { ...data, einladung_nr: String(von) };
  if (persons > 1) next.einladung_nr_bis = String(von + persons - 1);
  else delete next.einladung_nr_bis;
  return next;
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser || !hasPermission(authUser, 'teilnehmer')) {
      return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Bitte die Eingaben prüfen (Name, E-Mail).' }, { status: 400 });
    }
    const input = parsed.data;

    const supabase = getSupabase();
    const { data: form } = await supabase
      .from('forms')
      .select('id, title, title_ar')
      .eq('id', input.formId)
      .maybeSingle();
    if (!form) return NextResponse.json({ error: 'Formular nicht gefunden.' }, { status: 404 });

    const { data: fieldRows } = await supabase
      .from('form_fields')
      .select('field_key, field_type')
      .eq('form_id', form.id);
    const fields = (fieldRows || []) as { field_key: string; field_type: string }[];

    // Name und E-Mail in die Schluessel des Formulars legen, damit Listen,
    // Export und Einlass sie wie jede andere Anmeldung zeigen
    const emailKey = fields.find((f) => f.field_type === 'email')?.field_key;
    const countKey = personsField(fields)?.field_key;
    const email = input.email.toLowerCase();

    let data: Record<string, string | boolean> = {
      first_name: input.firstName,
      last_name: input.lastName,
      angelegt_von: authUser.email || '',
    };
    if (emailKey && email) data[emailKey] = email;
    if (countKey) data[countKey] = String(input.persons);
    if (input.free) data[FREE] = 'ja';

    // Sondereinladung (Eintritt frei): Einladungsnummern E-…, sonst normale
    // Teilnehmernummern — beide Male eine Nummer je Person, als Block.
    let einladungNr = 0;
    let ersteNr = 0;
    if (input.free) {
      einladungNr = (await einladungsBloecke(form.id)).hoechste + 1;
      data = mitEinladung(data, einladungNr, input.persons);
    } else {
      ersteNr = naechsteNummer(await vergebeneNummern(form.id), true);
      if (!ersteNr) return NextResponse.json({ error: 'Anlegen fehlgeschlagen.' }, { status: 500 });
      data = mitNummern(data, ersteNr, input.persons);
    }

    const { data: inserted, error } = await supabase
      .from('form_submissions')
      .insert({
        form_id: form.id,
        data,
        status: 'confirmed',
        email,
        privacy_consent_at: new Date().toISOString(),
        ip_hash: 'admin',
      })
      .select('id')
      .single();

    if (error || !inserted) {
      console.error('Teilnehmer anlegen:', error?.code);
      return NextResponse.json({ error: 'Anlegen fehlgeschlagen.' }, { status: 500 });
    }

    // Legen zwei Admins gleichzeitig an, behaelt die fruehere Einladung die
    // Nummer und die spaetere bekommt die naechste
    if (ersteNr) {
      ersteNr = await nummernEindeutigMachen(form.id, inserted.id, ersteNr, input.persons, data);
    }
    for (let versuch = 0; versuch < 3 && input.free; versuch++) {
      const { bloecke, hoechste } = await einladungsBloecke(form.id);
      const eigenerPlatz = bloecke.findIndex((b) => b.id === inserted.id);
      const bis = einladungNr + input.persons - 1;
      // Nur wer frueher angelegt wurde und sich ueberschneidet, hat Vorrang
      const belegt = bloecke.some((b, i) => i < eigenerPlatz && b.von <= bis && b.bis >= einladungNr);
      if (!belegt) break;
      einladungNr = hoechste + 1;
      data = mitEinladung(data, einladungNr, input.persons);
      await supabase.from('form_submissions').update({ data }).eq('id', inserted.id);
    }

    const { data: participant } = await supabase
      .from('form_submissions')
      .select('id, data, created_at, status, checked_in_at, email')
      .eq('id', inserted.id)
      .single();

    // Bestaetigung mit QR-Code — ein Fehler dabei macht das Anlegen nicht ungueltig
    let mailError = false;
    if (input.sendMail && email && process.env.SMTP_HOST) {
      try {
        const siteBase = (process.env.NEXT_PUBLIC_BASE_URL || SITE_URL).replace(/\/+$/, '');
        const { sendFormConfirmation } = await import('@/lib/mailer');
        const { getEventWhere, whenLine } = await import('@/lib/form-venue');
        const where = await getEventWhere(form.id);
        await sendFormConfirmation(email, input.firstName, form.title, 'de', false, {
          qrUrl: `${siteBase}/admin/einlass?c=${inserted.id}`,
          ...(input.free
            ? {
                nr: `E-${einladungNr}`,
                nrBis: input.persons > 1 ? String(einladungNr + input.persons - 1) : '',
                invitation: true,
              }
            : { nr: String(ersteNr), nrBis: input.persons > 1 ? String(ersteNr + input.persons - 1) : '' }),
          persons: input.persons,
          pageUrl: `${siteBase}/anmeldung/${inserted.id}?k=${passKey(inserted.id)}`,
          when: whenLine(where),
          venue: where.venue,
        });
      } catch (e) {
        console.error('Bestaetigung fuer angelegten Teilnehmer:', (e as Error)?.message);
        mailError = true;
      }
    }

    return NextResponse.json({ participant, mailError });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
