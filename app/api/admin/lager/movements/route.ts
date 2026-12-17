import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { MOVEMENT_TYPES, formatQuantity } from '@/lib/inventory';
import {
  dbErrorResponse,
  forbidden,
  getLagerUser,
  quantitySchema,
  toNumber,
} from '@/lib/inventory-server';
import { displayNameOf, withDisplayNames, type NamedUser } from '@/lib/user-name';

const MOVEMENT_COLUMNS =
  'id, type, quantity, note, created_at, user_name, ' +
  'item:inventory_items(id, name, unit), ' +
  'from_location:inventory_locations!inventory_movements_from_location_id_fkey(id, name), ' +
  'to_location:inventory_locations!inventory_movements_to_location_id_fkey(id, name), ' +
  'event:events(id, title, date), ' +
  'user:users(id, name, email)';

const listSchema = z.object({
  itemId: z.string().uuid().optional(),
  eventId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
});

const createSchema = z
  .object({
    itemId: z.string().uuid(),
    type: z.enum(MOVEMENT_TYPES),
    quantity: quantitySchema,
    fromLocationId: z.string().uuid().optional(),
    toLocationId: z.string().uuid().optional(),
    eventId: z.string().uuid().optional(),
    note: z.string().trim().max(300).optional().default(''),
  })
  .strict();

// Buchungsprotokoll, neueste zuerst
export async function GET(request: Request) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const url = new URL(request.url);
    const parsed = listSchema.safeParse({
      itemId: url.searchParams.get('itemId') || undefined,
      eventId: url.searchParams.get('eventId') || undefined,
      limit: url.searchParams.get('limit') || undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültiger Filter.' }, { status: 400 });
    }

    let query = getSupabase().from('inventory_movements').select(MOVEMENT_COLUMNS);
    if (parsed.data.itemId) query = query.eq('item_id', parsed.data.itemId);
    if (parsed.data.eventId) query = query.eq('event_id', parsed.data.eventId);

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(parsed.data.limit);
    if (error) return dbErrorResponse('Buchungen laden', error);

    // Supabase typisiert eingebettete Zeilen als Liste, liefert bei
    // n:1-Beziehungen aber ein einzelnes Objekt.
    const rows = (data || []) as unknown as Array<
      Record<string, unknown> & { user: NamedUser | null; user_name: string }
    >;

    // Aktueller Anzeigename des Kontos; ist es geloescht, der beim Buchen gemerkte Name
    const people = new Map<string, NamedUser>();
    for (const row of rows) if (row.user?.id) people.set(row.user.id, row.user);
    const names = new Map(
      (await withDisplayNames(Array.from(people.values()))).map((user) => [user.id, user.name]),
    );

    return NextResponse.json({
      movements: rows.map(({ user, ...row }) => ({
        ...row,
        quantity: toNumber(row.quantity),
        user_name: (user?.id && names.get(user.id)) || row.user_name || 'Unbekannt',
      })),
    });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}

// Zugang, Abgang oder Umlagerung buchen. Bestand und Protokoll aendert
// die Datenbankfunktion inventory_book in einem Schritt.
export async function POST(request: Request) {
  try {
    const authUser = await getLagerUser();
    if (!authUser) return forbidden();

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400 });
    }
    const input = parsed.data;

    const { data, error } = await getSupabase().rpc('inventory_book', {
      p_item_id: input.itemId,
      p_type: input.type,
      p_quantity: input.quantity,
      p_from: input.fromLocationId || null,
      p_to: input.toLocationId || null,
      p_event_id: input.eventId || null,
      p_user_id: authUser.id,
      p_user_name: await displayNameOf(authUser),
      p_note: input.note,
    });

    if (error) {
      return dbErrorResponse('Buchen', error, {
        '23503': 'Artikel, Lagerort oder Veranstaltung nicht gefunden.',
      });
    }

    switch (data?.error) {
      case undefined:
        return NextResponse.json({ id: data?.id }, { status: 201 });
      case 'insufficient':
        return NextResponse.json(
          {
            error: `Nicht genug Bestand an diesem Lagerort (vorhanden: ${formatQuantity(toNumber(data.available))}).`,
          },
          { status: 409 },
        );
      case 'location':
        return NextResponse.json({ error: 'Bitte den Lagerort angeben.' }, { status: 400 });
      case 'item':
        return NextResponse.json({ error: 'Artikel nicht gefunden.' }, { status: 404 });
      default:
        return NextResponse.json({ error: 'Ungültige Buchung.' }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
