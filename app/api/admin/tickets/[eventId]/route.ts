import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';
import { availableMethods, bankDetails, getStripe } from '@/lib/tickets-server';
import { paypalConfig } from '@/lib/paypal';
import { takenPerType } from '@/lib/tickets-availability';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authorize() {
  const user = await getAuthUser();
  return user && hasPermission(user, 'tickets') ? user : null;
}

// Alles zu einer Veranstaltung: Einstellungen, Ticketarten, Bestellungen
export async function GET(_request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  if (!(await authorize())) return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  const { eventId } = await params;
  if (!UUID.test(eventId)) return NextResponse.json({ error: 'Ungültig.' }, { status: 400 });

  const supabase = getSupabase();
  const [{ data: event }, { data: types }, { data: orders }, { data: tickets }] = await Promise.all([
    supabase
      .from('events')
      .select('id, title, title_ar, date, tickets_enabled, ticket_methods, tickets_close_at')
      .eq('id', eventId)
      .maybeSingle(),
    supabase.from('ticket_types').select('*').eq('event_id', eventId).order('sort').order('created_at'),
    supabase
      .from('ticket_orders')
      .select(
        'id, code, buyer_name, buyer_email, buyer_phone, locale, method, status, amount_cents, items, expires_at, paid_at, confirmed_by, cancelled_at, refunded, admin_note, created_at, stripe_payment_intent, paypal_capture_id',
      )
      .eq('event_id', eventId)
      .order('created_at', { ascending: false }),
    supabase.from('tickets').select('order_id, status, checked_in_at, nr').eq('event_id', eventId),
  ]);

  if (!event) return NextResponse.json({ error: 'Veranstaltung nicht gefunden.' }, { status: 404 });

  const taken = await takenPerType(eventId);
  const perOrder = new Map<string, { total: number; checkedIn: number; nrs: number[] }>();
  for (const t of tickets || []) {
    if (t.status !== 'valid') continue;
    const c = perOrder.get(t.order_id) || { total: 0, checkedIn: 0, nrs: [] };
    c.total++;
    if (t.checked_in_at) c.checkedIn++;
    c.nrs.push(t.nr);
    perOrder.set(t.order_id, c);
  }

  return NextResponse.json({
    event,
    // Was technisch eingerichtet ist — fuer Hinweise in der Oberflaeche
    setup: { paypal: Boolean(paypalConfig()), paypalLive: Boolean(paypalConfig()?.live), stripe: Boolean(getStripe()), webhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET), bank: Boolean(bankDetails()) },
    activeMethods: availableMethods(event.ticket_methods),
    types: (types || []).map((t) => ({ ...t, taken: taken.get(t.id) || 0 })),
    orders: (orders || []).map((o) => ({
      ...o,
      tickets: perOrder.get(o.id) || { total: 0, checkedIn: 0, nrs: [] },
    })),
  });
}

const settingsSchema = z
  .object({
    tickets_enabled: z.boolean(),
    ticket_methods: z.array(z.enum(['paypal', 'online', 'transfer', 'cash'])).max(4),
    tickets_close_at: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();

export async function PUT(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  if (!(await authorize())) return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  const { eventId } = await params;
  if (!UUID.test(eventId)) return NextResponse.json({ error: 'Ungültig.' }, { status: 400 });

  const parsed = settingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Angaben.' }, { status: 400 });

  const { error } = await getSupabase()
    .from('events')
    .update({ ...parsed.data, ticket_methods: [...new Set(parsed.data.ticket_methods)] })
    .eq('id', eventId);

  if (error) {
    console.error('Ticket-Einstellungen:', error.code, error.message);
    return NextResponse.json({ error: 'Speichern fehlgeschlagen.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
