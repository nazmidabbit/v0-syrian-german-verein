import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { dbErrorResponse, forbidden, getLagerUser, uuidSchema } from '@/lib/inventory-server';

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await getLagerUser())) return forbidden();

    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: 'Ungültige ID.' }, { status: 400 });
    }

    const { error } = await getSupabase().from('event_item_needs').delete().eq('id', id);
    if (error) return dbErrorResponse('Bedarf löschen', error);

    return NextResponse.json({ message: 'Bedarf entfernt.' });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
