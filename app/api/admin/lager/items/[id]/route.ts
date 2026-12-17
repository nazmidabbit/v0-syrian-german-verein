import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { INVENTORY_CATEGORIES } from '@/lib/inventory';
import { dbErrorResponse, forbidden, getLagerUser, uuidSchema } from '@/lib/inventory-server';

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    nameAr: z.string().trim().max(150).optional(),
    category: z.enum(INVENTORY_CATEGORIES).optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    minQuantity: z.number().min(0).max(9_999_999).optional(),
    note: z.string().trim().max(500).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: 'Ungültige ID.' }, { status: 400 });
    }

    const parsed = patchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400 });
    }

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (parsed.data.name !== undefined) update.name = parsed.data.name;
    if (parsed.data.nameAr !== undefined) update.name_ar = parsed.data.nameAr;
    if (parsed.data.category !== undefined) update.category = parsed.data.category;
    if (parsed.data.unit !== undefined) update.unit = parsed.data.unit;
    if (parsed.data.minQuantity !== undefined) update.min_quantity = parsed.data.minQuantity;
    if (parsed.data.note !== undefined) update.note = parsed.data.note;
    if (parsed.data.isActive !== undefined) update.is_active = parsed.data.isActive;

    const { data, error } = await getSupabase()
      .from('inventory_items')
      .update(update)
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) {
      return dbErrorResponse('Artikel ändern', error, {
        '23505': 'Ein Artikel mit diesem Namen existiert bereits.',
      });
    }
    if (!data) return NextResponse.json({ error: 'Artikel nicht gefunden.' }, { status: 404 });

    return NextResponse.json({ id: data.id });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}

// Loescht den Artikel samt Bestand, Buchungen und Bedarfseintraegen (ON DELETE CASCADE).
// Die Oberflaeche warnt davor und bietet "Archivieren" als Alternative an.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: 'Ungültige ID.' }, { status: 400 });
    }

    const { error } = await getSupabase().from('inventory_items').delete().eq('id', id);
    if (error) return dbErrorResponse('Artikel löschen', error);

    return NextResponse.json({ message: 'Artikel gelöscht.' });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
