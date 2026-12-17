import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import {
  dbErrorResponse,
  forbidden,
  getLagerUser,
  quantitySchema,
  toNumber,
  uuidSchema,
} from '@/lib/inventory-server';

// Entweder einen Bedarf setzen (anlegen oder Menge aendern) oder die
// Bedarfsliste einer anderen Veranstaltung uebernehmen.
const postSchema = z.union([
  z
    .object({
      eventId: z.string().uuid(),
      itemId: z.string().uuid(),
      quantity: quantitySchema,
      note: z.string().trim().max(300).optional().default(''),
    })
    .strict(),
  z
    .object({
      eventId: z.string().uuid(),
      copyFromEventId: z.string().uuid(),
    })
    .strict(),
]);

const FOREIGN_KEY_MESSAGE = { '23503': 'Veranstaltung oder Artikel nicht gefunden.' };

// Bedarfsliste einer Veranstaltung samt bereits entnommener Menge je Artikel
export async function GET(request: Request) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const eventId = new URL(request.url).searchParams.get('eventId') || '';
    if (!uuidSchema.safeParse(eventId).success) {
      return NextResponse.json({ error: 'Ungültige Veranstaltung.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const [needs, movements] = await Promise.all([
      supabase
        .from('event_item_needs')
        .select('id, event_id, item_id, quantity, note')
        .eq('event_id', eventId),
      supabase
        .from('inventory_movements')
        .select('item_id, type, quantity')
        .eq('event_id', eventId)
        .in('type', ['in', 'out']),
    ]);

    const failed = needs.error || movements.error;
    if (failed) return dbErrorResponse('Bedarf laden', failed);

    // Entnommen = Abgaenge fuer die Veranstaltung minus Rueckgaben
    const taken = new Map<string, number>();
    for (const row of movements.data || []) {
      const sign = row.type === 'out' ? 1 : -1;
      taken.set(row.item_id, (taken.get(row.item_id) || 0) + sign * toNumber(row.quantity));
    }

    return NextResponse.json({
      needs: (needs.data || []).map((need) => ({
        ...need,
        quantity: toNumber(need.quantity),
        taken: Math.max(0, taken.get(need.item_id) || 0),
      })),
    });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const parsed = postSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400 });
    }
    const input = parsed.data;
    const supabase = getSupabase();

    if ('copyFromEventId' in input) {
      if (input.copyFromEventId === input.eventId) {
        return NextResponse.json({ error: 'Bitte eine andere Veranstaltung wählen.' }, { status: 400 });
      }

      const { data: source, error: sourceError } = await supabase
        .from('event_item_needs')
        .select('item_id, quantity, note')
        .eq('event_id', input.copyFromEventId);
      if (sourceError) return dbErrorResponse('Bedarf kopieren', sourceError);
      if (!source || source.length === 0) {
        return NextResponse.json({ error: 'Die gewählte Veranstaltung hat keine Bedarfsliste.' }, { status: 404 });
      }

      // Bereits eingetragene Artikel bleiben unveraendert
      const { data: copied, error } = await supabase
        .from('event_item_needs')
        .upsert(
          source.map((row) => ({ ...row, event_id: input.eventId })),
          { onConflict: 'event_id,item_id', ignoreDuplicates: true },
        )
        .select('id');
      if (error) return dbErrorResponse('Bedarf kopieren', error, FOREIGN_KEY_MESSAGE);

      return NextResponse.json({ copied: copied?.length || 0 }, { status: 201 });
    }

    const { error } = await supabase.from('event_item_needs').upsert(
      {
        event_id: input.eventId,
        item_id: input.itemId,
        quantity: input.quantity,
        note: input.note,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'event_id,item_id' },
    );
    if (error) return dbErrorResponse('Bedarf speichern', error, FOREIGN_KEY_MESSAGE);

    return NextResponse.json({ message: 'Bedarf gespeichert.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
