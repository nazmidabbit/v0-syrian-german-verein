import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { dbErrorResponse, forbidden, getLagerUser } from '@/lib/inventory-server';

const createSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional().default(''),
  })
  .strict();

export async function POST(request: Request) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400 });
    }

    const { data, error } = await getSupabase()
      .from('inventory_locations')
      .insert({ name: parsed.data.name, description: parsed.data.description })
      .select('id, name, description, is_active')
      .single();

    if (error || !data) {
      return dbErrorResponse('Lagerort anlegen', error || {}, {
        '23505': 'Ein Lagerort mit diesem Namen existiert bereits.',
      });
    }

    return NextResponse.json({ location: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
