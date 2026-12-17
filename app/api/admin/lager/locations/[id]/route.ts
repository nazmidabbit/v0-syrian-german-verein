import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { dbErrorResponse, forbidden, getLagerUser, uuidSchema } from '@/lib/inventory-server';

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(300).optional(),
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
    if (parsed.data.description !== undefined) update.description = parsed.data.description;
    if (parsed.data.isActive !== undefined) update.is_active = parsed.data.isActive;

    const { data, error } = await getSupabase()
      .from('inventory_locations')
      .update(update)
      .eq('id', id)
      .select('id, name, description, is_active')
      .maybeSingle();

    if (error) {
      return dbErrorResponse('Lagerort ändern', error, {
        '23505': 'Ein Lagerort mit diesem Namen existiert bereits.',
      });
    }
    if (!data) return NextResponse.json({ error: 'Lagerort nicht gefunden.' }, { status: 404 });

    return NextResponse.json({ location: data });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: 'Ungültige ID.' }, { status: 400 });
    }

    // Lagerorte mit Bestand oder Buchungen schuetzt die Datenbank (ON DELETE RESTRICT)
    const { error } = await getSupabase().from('inventory_locations').delete().eq('id', id);
    if (error) {
      // 23001 = RESTRICT verletzt, 23503 = dasselbe bei aelteren Postgres-Versionen
      const inUse =
        'Dieser Lagerort hat Bestand oder Buchungen und kann nicht gelöscht werden. Bitte stattdessen deaktivieren.';
      return dbErrorResponse('Lagerort löschen', error, { '23001': inUse, '23503': inUse });
    }

    return NextResponse.json({ message: 'Lagerort gelöscht.' });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
