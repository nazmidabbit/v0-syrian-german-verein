import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';
import { MAX_PERSONS } from '@/lib/forms';
import { getEntryFeeCents, paymentInfo, PAID_AT, PAID_BY, PAID_CENTS, PAID_PERSONS } from '@/lib/entry-fee';

export const dynamic = 'force-dynamic';

// Einlasskontrolle: QR-Code oder Teilnehmernummer nachschlagen und einchecken.
// Laeuft unter derselben Berechtigung wie die Teilnehmer-Seite — am Eingang
// steht selten jemand, der Formulare bearbeiten darf.

// Am Eingang einer Veranstaltung kommen mehrere Listen zusammen: die
// Anmeldung, weitere Formulare (z. B. Ehrung) und verkaufte Tickets. Ein
// gescannter QR-Code soll gefunden werden, egal welche davon gerade
// ausgewaehlt ist — deshalb sucht der Scan in allen Formularen derselben
// Veranstaltung. eventId statt formId: Aufruf aus der Ticket-Auswahl.
const bodySchema = z
  .object({
    formId: z.string().uuid().optional(),
    eventId: z.string().uuid().optional(),
    // QR-Inhalt, Nummer oder ID — die Aufloesung macht der Server
    code: z.string().min(1).max(300),
    // paid: Eintritt bar kassiert — bucht die Zahlung und laesst ein
    action: z.enum(['lookup', 'checkin', 'undo', 'paid']).default('lookup'),
    // Nur bei "paid": so viele Personen sind tatsaechlich gekommen
    persons: z.number().int().min(1).max(MAX_PERSONS).optional(),
  })
  .strict()
  .refine((body) => Boolean(body.formId || body.eventId));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Der QR-Code enthaelt eine Adresse wie https://…/admin/einlass?c=<id>.
// Wer stattdessen die Nummer eintippt, kommt hier mit "42" an.
function resolveCode(raw: string): { id?: string; nr?: string; inv?: string } {
  const code = raw.trim();

  // Einladungsnummer: "E-7", "e7", "E 7"
  const invitation = code.match(/^E\s*-?\s*(\d{1,6})$/i);
  if (invitation) return { inv: String(Number(invitation[1])) };

  if (UUID.test(code)) return { id: code };

  if (/^\d{1,6}$/.test(code)) return { nr: String(Number(code)) };

  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code);
      const fromQuery = url.searchParams.get('c') || '';
      if (UUID.test(fromQuery)) return { id: fromQuery };
      if (/^\d{1,6}$/.test(fromQuery)) return { nr: String(Number(fromQuery)) };

      const last = url.pathname.split('/').filter(Boolean).pop() || '';
      if (UUID.test(last)) return { id: last };
    } catch {
      // kein gueltiger Link — faellt unten durch
    }
  }

  return {};
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser || !hasPermission(authUser, 'teilnehmer')) {
      return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }

    const { code, action } = parsed.data;
    const kassiert = action === 'paid';
    const target = resolveCode(code);
    if (!target.id && !target.nr && !target.inv) {
      return NextResponse.json({ found: false, reason: 'unreadable' });
    }

    const supabase = getSupabase();
    const COLUMNS = 'id, form_id, data, status, checked_in_at';
    type Row = { id: string; form_id: string; data: unknown; status: string; checked_in_at: string | null };

    // Welche Formulare gehoeren zu diesem Eingang?
    let eventId = parsed.data.eventId || '';
    if (parsed.data.formId) {
      const { data: own } = await supabase.from('forms').select('event_id').eq('id', parsed.data.formId).maybeSingle();
      eventId = (own?.event_id as string | null) || '';
    }
    let eventForms: string[] = [];
    if (eventId) {
      const { data: siblings } = await supabase
        .from('forms')
        .select('id, form_submissions(count)')
        .eq('event_id', eventId);
      // Groesste Liste zuerst — dort wird eine getippte Nummer zuerst gesucht
      eventForms = ((siblings || []) as unknown as Array<{ id: string; form_submissions: { count: number }[] }>)
        .sort((a, b) => (b.form_submissions?.[0]?.count ?? 0) - (a.form_submissions?.[0]?.count ?? 0))
        .map((f) => f.id);
    }
    // QR-Code (ID): alle Formulare der Veranstaltung. Getippte Nummer: nur
    // das ausgewaehlte Formular, denn Nummern gibt es je Formular einmal.
    const idForms = [...new Set([...(parsed.data.formId ? [parsed.data.formId] : []), ...eventForms])];
    const nrForms = parsed.data.formId ? [parsed.data.formId] : eventForms;
    if (idForms.length === 0) return NextResponse.json({ found: false, reason: 'unknown' });

    let found: Row | null = null;
    let error: { code?: string } | null = null;

    if (target.id) {
      const res = await supabase.from('form_submissions').select(COLUMNS).eq('id', target.id).in('form_id', idForms).maybeSingle();
      found = res.data as Row | null;
      error = res.error;
    } else {
      for (const fid of nrForms) {
        const query = supabase.from('form_submissions').select(COLUMNS).eq('form_id', fid);
        const res = target.inv
          ? await query
              .or(`data->>einladung_nr.eq.${target.inv},data->>einladung_nr_alt.eq.${target.inv}`)
              .limit(1)
              .maybeSingle()
          : await query.eq('data->>teilnehmer_nr', target.nr).maybeSingle();
        found = res.data as Row | null;
        error = res.error;

        // Bei einer Gruppe gilt jede Nummer des Blocks, nicht nur die erste
        if (!found && !error && target.nr) {
          const { data: groups, error: groupError } = await supabase
            .from('form_submissions')
            .select(COLUMNS)
            .eq('form_id', fid)
            .not('data->>teilnehmer_nr_bis', 'is', null)
            .limit(5000);
          error = groupError;
          const nr = Number(target.nr);
          found =
            ((groups || []) as Row[]).find((g) => {
              const d = g.data as Record<string, unknown>;
              return nr >= Number(d.teilnehmer_nr) && nr <= Number(d.teilnehmer_nr_bis);
            }) || null;
        }
        // Ebenso bei einer Sondereinladung fuer mehrere Personen (E-42 bis E-45)
        if (!found && !error && target.inv) {
          const { data: groups, error: groupError } = await supabase
            .from('form_submissions')
            .select(COLUMNS)
            .eq('form_id', fid)
            .not('data->>einladung_nr_bis', 'is', null)
            .limit(5000);
          error = groupError;
          const nr = Number(target.inv);
          found =
            ((groups || []) as Row[]).find((g) => {
              const d = g.data as Record<string, unknown>;
              return nr >= Number(d.einladung_nr) && nr <= Number(d.einladung_nr_bis);
            }) || null;
        }
        if (found || error) break;
      }
    }

    if (error) {
      console.error('Einlass-Suche:', error.code);
      return NextResponse.json({ error: 'Fehler beim Suchen.' }, { status: 500 });
    }
    // Unbekannter Code: die Person steht nicht auf der Liste
    if (!found) return NextResponse.json({ found: false, reason: 'unknown' });

    // Ab hier zaehlt das Formular, zu dem die Anmeldung wirklich gehoert
    const formId = found.form_id;
    let participant = found;
    const wasCheckedIn = Boolean(found.checked_in_at);

    // Wer abgesagt hat, wird nicht stillschweigend eingelassen. Der Code wird
    // trotzdem erkannt, damit am Eingang Name und Grund zu sehen sind.
    if (found.status === 'cancelled' && (action === 'checkin' || kassiert)) {
      return NextResponse.json({ found: true, cancelled: true, participant: found });
    }

    // Eintritt: Preis pro Person mal Personenzahl dieser Anmeldung
    const feeCents = await getEntryFeeCents(formId);
    const { data: fieldRows } = await supabase
      .from('form_fields')
      .select('field_key, field_type')
      .eq('form_id', formId);
    const fields = (fieldRows || []) as { field_key: string; field_type: string }[];
    const foundData = (found.data || {}) as Record<string, unknown>;
    const due = paymentInfo(feeCents, fields, foundData);

    // Wer noch zahlen muss, kommt mit dem Scan allein nicht hinein — erst
    // der Knopf "Bezahlt" am Eingang bucht Zahlung und Einlass zusammen.
    if (action === 'checkin' && !wasCheckedIn && feeCents > 0 && !due.paid && !due.free) {
      return NextResponse.json({ found: true, paymentDue: true, participant: found, payment: due });
    }

    // Ein zweiter Scan derselben Person darf den ersten Zeitpunkt nicht
    // ueberschreiben — sonst ist nicht mehr zu sehen, wann sie kam.
    if (((action === 'checkin' || kassiert) && !wasCheckedIn) || action === 'undo' || (kassiert && !due.paid && !due.free && feeCents > 0)) {
      const now = new Date().toISOString();
      const update: Record<string, unknown> = {};
      if (action === 'undo') {
        // Zuruecknehmen heisst: der Scan war ein Irrtum — dann auch die
        // dabei gebuchte Zahlung, sonst stimmt die Kasse nicht
        const rest = { ...foundData };
        for (const key of [PAID_AT, PAID_CENTS, PAID_PERSONS, PAID_BY]) delete rest[key];
        update.checked_in_at = null;
        update.data = rest;
      } else {
        if (!wasCheckedIn) update.checked_in_at = now;
        if (kassiert && !due.paid && !due.free && feeCents > 0) {
          const persons = parsed.data.persons ?? due.persons;
          update.data = {
            ...foundData,
            [PAID_AT]: now,
            [PAID_CENTS]: String(feeCents * persons),
            [PAID_PERSONS]: String(persons),
            [PAID_BY]: authUser.email || '',
          };
        }
      }

      const { data: updated, error: updateError } = await supabase
        .from('form_submissions')
        .update(update)
        .eq('id', found.id)
        .select(COLUMNS)
        .single();

      if (updateError) {
        console.error('Einlass-Check-in:', updateError.code);
        return NextResponse.json({ error: 'Check-in fehlgeschlagen.' }, { status: 500 });
      }
      participant = updated as Row;
    }

    const { count: checkedIn } = await supabase
      .from('form_submissions')
      .select('*', { count: 'exact', head: true })
      .eq('form_id', formId)
      .not('checked_in_at', 'is', null);

    return NextResponse.json({
      found: true,
      alreadyCheckedIn: (action === 'checkin' || kassiert) && wasCheckedIn,
      participant,
      payment:
        feeCents > 0 ? paymentInfo(feeCents, fields, (participant.data || {}) as Record<string, unknown>) : undefined,
      // Der Zaehler gilt nur fuer die ausgewaehlte Liste
      checkedIn: formId === parsed.data.formId ? checkedIn || 0 : undefined,
    });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
