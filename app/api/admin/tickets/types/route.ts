import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const typeFields = {
  name: z.string().trim().min(1).max(100),
  name_ar: z.string().trim().max(100).default(''),
  description: z.string().trim().max(300).default(''),
  description_ar: z.string().trim().max(300).default(''),
  price_cents: z.number().int().min(0).max(1_000_000),
  capacity: z.number().int().min(1).max(100_000).nullable(),
  max_per_order: z.number().int().min(1).max(50).default(10),
  sort: z.number().int().min(0).max(1000).default(0),
  is_active: z.boolean().default(true),
};

const createSchema = z.object({ event_id: z.string().uuid(), ...typeFields }).strict();
const updateSchema = z.object({ id: z.string().uuid(), ...typeFields }).strict();
const deleteSchema = z.object({ id: z.string().uuid() }).strict();

async function authorize() {
  const user = await getAuthUser();
  return user && hasPermission(user, 'tickets') ? user : null;
}

export async function POST(request: Request) {
  if (!(await authorize())) return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Angaben.' }, { status: 400 });

  const { data, error } = await getSupabase().from('ticket_types').insert(parsed.data).select().single();
  if (error) {
    console.error('Ticketart anlegen:', error.code, error.message);
    return NextResponse.json({ error: 'Speichern fehlgeschlagen.' }, { status: 500 });
  }
  return NextResponse.json({ type: data }, { status: 201 });
}

// Name und Preis aendern sich nur fuer kuenftige Bestellungen — bestehende
// tragen ihre eigene Momentaufnahme
export async function PUT(request: Request) {
  if (!(await authorize())) return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Angaben.' }, { status: 400 });

  const { id, ...rest } = parsed.data;
  const { data, error } = await getSupabase().from('ticket_types').update(rest).eq('id', id).select().single();
  if (error) {
    console.error('Ticketart aendern:', error.code, error.message);
    return NextResponse.json({ error: 'Speichern fehlgeschlagen.' }, { status: 500 });
  }
  return NextResponse.json({ type: data });
}

// Loeschen nur, solange niemand diese Art bestellt hat — sonst abschalten
export async function DELETE(request: Request) {
  if (!(await authorize())) return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Angaben.' }, { status: 400 });

  const supabase = getSupabase();
  const { data: type } = await supabase.from('ticket_types').select('event_id').eq('id', parsed.data.id).maybeSingle();
  if (!type) return NextResponse.json({ error: 'Nicht gefunden.' }, { status: 404 });

  const { data: orders } = await supabase.from('ticket_orders').select('items').eq('event_id', type.event_id);
  const used = (orders || []).some((o) =>
    (o.items as { type_id: string }[]).some((i) => i.type_id === parsed.data.id),
  );
  if (used) {
    return NextResponse.json(
      { error: 'Diese Ticketart wurde schon bestellt. Bitte stattdessen deaktivieren.' },
      { status: 409 },
    );
  }

  const { error } = await supabase.from('ticket_types').delete().eq('id', parsed.data.id);
  if (error) return NextResponse.json({ error: 'Löschen fehlgeschlagen.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
