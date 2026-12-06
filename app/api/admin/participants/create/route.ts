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
// (Ehrengaeste, Helfer, Anmeldung am Telefon). Sie bekommen Nummer und
// QR-Code wie alle anderen; auf Wunsch sind sie vom Eintritt befreit.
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

    // Von Hand angelegte Teilnehmer bekommen immer eine Nummer
    let ersteNr = naechsteNummer(await vergebeneNummern(form.id), true) || 1;
    data = mitNummern(data, ersteNr, input.persons);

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

    ersteNr = await nummernEindeutigMachen(form.id, inserted.id, ersteNr, input.persons, data);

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
        await sendFormConfirmation(email, input.firstName, form.title, 'de', false, {
          qrUrl: `${siteBase}/admin/einlass?c=${inserted.id}`,
          nr: String(ersteNr),
          nrBis: input.persons > 1 ? String(ersteNr + input.persons - 1) : '',
          persons: input.persons,
          pageUrl: `${siteBase}/anmeldung/${inserted.id}?k=${passKey(inserted.id)}`,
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
