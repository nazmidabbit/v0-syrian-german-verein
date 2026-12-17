import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { dbErrorResponse, forbidden, getLagerUser, toNumber } from '@/lib/inventory-server';

// Uebersicht fuer /admin/lager: Lagerorte, Artikel mit Bestand je Lagerort
// und die Veranstaltungen fuer die Auswahllisten - in einem Aufruf.
export async function GET() {
  try {
    if (!(await getLagerUser())) return forbidden();

    const supabase = getSupabase();
    const [locations, items, stock, events] = await Promise.all([
      supabase
        .from('inventory_locations')
        .select('id, name, description, is_active')
        .order('name', { ascending: true }),
      supabase
        .from('inventory_items')
        .select('id, name, name_ar, category, unit, min_quantity, note, is_active')
        .order('name', { ascending: true }),
      supabase.from('inventory_stock').select('item_id, location_id, quantity'),
      supabase.from('events').select('id, title, date').order('date', { ascending: false }),
    ]);

    const failed = locations.error || items.error || stock.error;
    if (failed) return dbErrorResponse('Übersicht', failed);

    const stockByItem = new Map<string, { location_id: string; quantity: number }[]>();
    for (const row of stock.data || []) {
      const list = stockByItem.get(row.item_id) || [];
      list.push({ location_id: row.location_id, quantity: toNumber(row.quantity) });
      stockByItem.set(row.item_id, list);
    }

    return NextResponse.json({
      locations: locations.data || [],
      items: (items.data || []).map((item) => {
        const entries = stockByItem.get(item.id) || [];
        return {
          ...item,
          min_quantity: toNumber(item.min_quantity),
          stock: entries,
          total: entries.reduce((sum, entry) => sum + entry.quantity, 0),
        };
      }),
      // Veranstaltungen sind nur Auswahlhilfe - ein Fehler dort blockiert das Lager nicht
      events: events.error ? [] : events.data || [],
    });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
