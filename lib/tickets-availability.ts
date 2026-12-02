// Wie viele Tickets je Art noch zu haben sind. Bezahlt oder noch reserviert
// zaehlt als vergeben — dieselbe Regel wie in create_ticket_order (SQL).
// Nur auf dem Server verwenden.

import { getSupabase } from '@/lib/supabase';
import { effectiveStatus, type OrderItem, type OrderStatus } from '@/lib/tickets';

export async function takenPerType(eventId: string): Promise<Map<string, number>> {
  const { data } = await getSupabase()
    .from('ticket_orders')
    .select('items, status, expires_at')
    .eq('event_id', eventId)
    .in('status', ['paid', 'pending']);

  const taken = new Map<string, number>();
  for (const order of (data || []) as { items: OrderItem[]; status: OrderStatus; expires_at: string | null }[]) {
    const status = effectiveStatus(order);
    if (status !== 'paid' && status !== 'pending') continue;
    for (const item of order.items || []) {
      taken.set(item.type_id, (taken.get(item.type_id) || 0) + item.qty);
    }
  }
  return taken;
}
