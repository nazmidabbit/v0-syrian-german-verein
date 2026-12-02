import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { availableMethods } from '@/lib/tickets-server';
import { takenPerType } from '@/lib/tickets-availability';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Oeffentlich: Ticketarten einer Veranstaltung mit Restplaetzen und den
// Zahlarten, die gerade wirklich funktionieren
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ enabled: false });

  try {
    const supabase = getSupabase();
    const { data: event, error } = await supabase
      .from('events')
      .select('id, date, tickets_enabled, ticket_methods, tickets_close_at')
      .eq('id', id)
      .maybeSingle();

    // Ohne tickets.sql gibt es die Spalten nicht — dann eben kein Verkauf
    if (error || !event || !event.tickets_enabled) return NextResponse.json({ enabled: false });

    const closesAt = event.tickets_close_at || event.date;
    const closed = closesAt ? new Date(closesAt).getTime() < Date.now() : false;

    const { data: types } = await supabase
      .from('ticket_types')
      .select('id, name, name_ar, description, description_ar, price_cents, capacity, max_per_order')
      .eq('event_id', id)
      .eq('is_active', true)
      .order('sort')
      .order('created_at');

    const taken = await takenPerType(id);

    return NextResponse.json({
      enabled: true,
      closed,
      methods: availableMethods(event.ticket_methods),
      types: (types || []).map((t) => ({
        id: t.id,
        name: t.name,
        name_ar: t.name_ar,
        description: t.description,
        description_ar: t.description_ar,
        price_cents: t.price_cents,
        max_per_order: t.max_per_order,
        // null = unbegrenzt
        left: t.capacity == null ? null : Math.max(0, t.capacity - (taken.get(t.id) || 0)),
      })),
    });
  } catch {
    return NextResponse.json({ enabled: false });
  }
}
