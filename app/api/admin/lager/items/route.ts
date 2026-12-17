import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { INVENTORY_CATEGORIES } from '@/lib/inventory';
import { dbErrorResponse, forbidden, getLagerUser, quantitySchema } from '@/lib/inventory-server';
import { displayNameOf } from '@/lib/user-name';

const createSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    nameAr: z.string().trim().max(150).optional().default(''),
    category: z.enum(INVENTORY_CATEGORIES).optional().default('sonstiges'),
    unit: z.string().trim().min(1).max(30).optional().default('Stück'),
    minQuantity: z.number().min(0).max(9_999_999).optional().default(0),
    note: z.string().trim().max(500).optional().default(''),
    // Optionaler Anfangsbestand - wird als erste Zugangs-Buchung festgehalten
    initialQuantity: quantitySchema.optional(),
    locationId: z.string().uuid().optional(),
  })
  .strict()
  .refine((value) => value.initialQuantity === undefined || value.locationId !== undefined);

export async function POST(request: Request) {
  try {
    const authUser = await getLagerUser();
    if (!authUser) return forbidden();

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('inventory_items')
      .insert({
        name: parsed.data.name,
        name_ar: parsed.data.nameAr,
        category: parsed.data.category,
        unit: parsed.data.unit,
        min_quantity: parsed.data.minQuantity,
        note: parsed.data.note,
      })
      .select('id')
      .single();

    if (error || !data) {
      return dbErrorResponse('Artikel anlegen', error || {}, {
        '23505': 'Ein Artikel mit diesem Namen existiert bereits.',
      });
    }

    // Der Artikel ist angelegt; scheitert nur der Anfangsbestand, wird das
    // gemeldet statt den Artikel wieder zu verwerfen.
    let stockBooked = true;
    if (parsed.data.initialQuantity !== undefined) {
      const { data: booked, error: bookError } = await supabase.rpc('inventory_book', {
        p_item_id: data.id,
        p_type: 'in',
        p_quantity: parsed.data.initialQuantity,
        p_from: null,
        p_to: parsed.data.locationId,
        p_event_id: null,
        p_user_id: authUser.id,
        p_user_name: await displayNameOf(authUser),
        p_note: 'Anfangsbestand',
      });
      if (bookError || booked?.error) {
        console.error('Anfangsbestand fehlgeschlagen:', bookError?.code || booked?.error);
        stockBooked = false;
      }
    }

    return NextResponse.json({ id: data.id, stockBooked }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
