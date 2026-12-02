import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { keyMatches, syncOnlineOrder } from '@/lib/tickets-server';
import { effectiveStatus } from '@/lib/tickets';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Zustand einer Bestellung fuer die Ticket-Seite, die nach der Rueckkehr von
// Stripe wartet, bis die Zahlung bestaetigt ist. Nur mit dem Schluessel aus
// dem Link.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = new URL(request.url).searchParams.get('k') || '';
  if (!UUID.test(id)) return NextResponse.json({ error: 'notFound' }, { status: 404 });

  const supabase = getSupabase();
  const { data: order } = await supabase
    .from('ticket_orders')
    .select('id, status, amount_cents, expires_at, access_key, stripe_session_id, paypal_order_id')
    .eq('id', id)
    .maybeSingle();

  if (!order || !keyMatches(order.access_key, key)) {
    return NextResponse.json({ error: 'notFound' }, { status: 404 });
  }

  if (order.status === 'pending' && (order.stripe_session_id || order.paypal_order_id)) {
    await syncOnlineOrder(order);
    const { data: fresh } = await supabase
      .from('ticket_orders')
      .select('status, expires_at')
      .eq('id', id)
      .single();
    if (fresh) return NextResponse.json({ status: effectiveStatus(fresh) });
  }

  return NextResponse.json({ status: effectiveStatus(order) });
}
