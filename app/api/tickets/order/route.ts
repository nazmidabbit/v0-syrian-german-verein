import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { rateLimit } from '@/lib/rate-limit';
import { getClientIp } from '@/lib/form-token';
import {
  availableMethods,
  baseUrl,
  fulfillOrder,
  getStripe,
  newAccessKey,
  newOrderCode,
  notifyAdminPending,
  sendPendingMail,
} from '@/lib/tickets-server';
import { isInstantMethod, ticketPagePath, type OrderItem } from '@/lib/tickets';
import { createPaypalOrder, PaypalError } from '@/lib/paypal';

export const dynamic = 'force-dynamic';

const orderSchema = z
  .object({
    eventId: z.string().uuid(),
    items: z
      .array(z.object({ typeId: z.string().uuid(), qty: z.number().int().min(0).max(50) }).strict())
      .min(1)
      .max(20),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(200),
    phone: z.string().trim().max(40).optional().default(''),
    method: z.enum(['paypal', 'online', 'transfer', 'cash']),
    locale: z.enum(['de', 'ar']).optional().default('de'),
    privacyConsent: z.literal(true),
    // Honeypot — muss leer bleiben
    company: z.string().max(200).optional().default(''),
  })
  .strict();

// Wie lange Plaetze reserviert bleiben
const ONLINE_HOLD_MS = 35 * 60_000; // Stripe-Sitzung laeuft 30 Minuten
const OFFLINE_HOLD_MS = 7 * 24 * 3600_000;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = rateLimit(`tickets:${ip}`, 8, 10 * 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'rateLimited' }, { status: 429 });

  const parsed = orderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const input = parsed.data;

  // Bots fuellen das versteckte Feld — so tun, als waere alles gut
  if (input.company) return NextResponse.json({ ok: true });

  const items = input.items.filter((i) => i.qty > 0);
  if (items.length === 0) return NextResponse.json({ error: 'empty' }, { status: 400 });

  try {
    const supabase = getSupabase();
    const { data: event } = await supabase
      .from('events')
      .select('id, title, title_ar, date, tickets_enabled, ticket_methods, tickets_close_at')
      .eq('id', input.eventId)
      .maybeSingle();

    if (!event || !event.tickets_enabled) return NextResponse.json({ error: 'notAvailable' }, { status: 404 });

    const closesAt = event.tickets_close_at || event.date;
    if (closesAt && new Date(closesAt).getTime() < Date.now()) {
      return NextResponse.json({ error: 'closed' }, { status: 409 });
    }

    // Preis kommt immer aus der Datenbank, nie aus dem Browser
    const methods = availableMethods(event.ticket_methods);
    const now = Date.now();
    let hold = isInstantMethod(input.method) ? now + ONLINE_HOLD_MS : now + OFFLINE_HOLD_MS;
    // Ueber den Anmeldeschluss hinaus wird nichts reserviert
    if (closesAt) hold = Math.min(hold, Math.max(new Date(closesAt).getTime(), now + ONLINE_HOLD_MS));

    const { data: result, error } = await supabase.rpc('create_ticket_order', {
      p_event_id: event.id,
      p_items: items.map((i) => ({ type_id: i.typeId, qty: i.qty })),
      p_buyer_name: input.name,
      p_buyer_email: input.email,
      p_buyer_phone: input.phone,
      p_locale: input.locale,
      p_method: input.method,
      p_code: newOrderCode(),
      p_access_key: newAccessKey(),
      p_expires_at: new Date(hold).toISOString(),
    });

    if (error) {
      console.error('Ticketbestellung:', error.code, error.message);
      return NextResponse.json({ error: 'serverError' }, { status: 500 });
    }
    if (result?.error) {
      return NextResponse.json({ error: result.error, left: result.left ?? null }, { status: 409 });
    }

    const order = result.order as {
      id: string;
      access_key: string;
      method: string;
      amount_cents: number;
      items: OrderItem[];
      code: string;
    };
    const ticketPage = ticketPagePath(order.id, order.access_key);

    // Alles kostenlos: Tickets sofort
    if (order.method === 'free') {
      await fulfillOrder(order.id, { confirmedBy: 'kostenlos' });
      return NextResponse.json({ redirect: ticketPage });
    }

    // Gewaehlte Zahlart muss erlaubt und eingerichtet sein — erst hier
    // geprueft, weil eine Gratis-Bestellung gar keine braucht
    if (!methods.includes(input.method)) {
      await supabase.from('ticket_orders').update({ status: 'cancelled' }).eq('id', order.id);
      return NextResponse.json({ error: 'methodUnavailable' }, { status: 409 });
    }

    const eventTitle = input.locale === 'ar' && event.title_ar ? event.title_ar : event.title;
    const cancelUrl = `${baseUrl()}/veranstaltungen/${event.id}?tickets=abgebrochen`;

    if (order.method === 'paypal') {
      try {
        const paypal = await createPaypalOrder({
          orderId: order.id,
          code: order.code,
          amountCents: order.amount_cents,
          items: order.items,
          eventTitle,
          locale: input.locale,
          returnUrl: `${baseUrl()}${ticketPage}&paid=1`,
          cancelUrl,
        });
        await supabase.from('ticket_orders').update({ paypal_order_id: paypal.paypalOrderId }).eq('id', order.id);
        return NextResponse.json({ redirect: paypal.approveUrl });
      } catch (paypalError) {
        // PayPals Kurzcode (z. B. AUTH, INVALID_PARAMETER_SYNTAX) hilft bei der
        // Fehlersuche und verraet nichts Vertrauliches
        const reason = paypalError instanceof PaypalError ? paypalError.issue || String(paypalError.status) : 'UNKNOWN';
        console.error('PayPal-Checkout:', reason, (paypalError as Error)?.message);
        await supabase.from('ticket_orders').update({ status: 'cancelled' }).eq('id', order.id);
        return NextResponse.json({ error: 'paymentError', reason }, { status: 502 });
      }
    }

    if (order.method === 'online') {
      const stripe = getStripe()!;
      try {
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          // Zahlarten (Karte, PayPal, Apple/Google Pay, SEPA, Klarna …)
          // werden im Stripe-Dashboard freigeschaltet, nicht hier
          line_items: order.items.map((item) => ({
            quantity: item.qty,
            price_data: {
              currency: 'eur',
              unit_amount: item.price_cents,
              product_data: {
                name: `${eventTitle} – ${input.locale === 'ar' && item.name_ar ? item.name_ar : item.name}`,
              },
            },
          })),
          customer_email: input.email,
          client_reference_id: order.id,
          metadata: { order_id: order.id, order_code: order.code },
          payment_intent_data: { metadata: { order_id: order.id, order_code: order.code } },
          locale: 'auto',
          // Stripe verlangt mindestens 30 Minuten — eine Minute Puffer fuer
          // die Laufzeit der Anfrage
          expires_at: Math.floor((Date.now() + 31 * 60_000) / 1000),
          success_url: `${baseUrl()}${ticketPage}&paid=1`,
          cancel_url: cancelUrl,
        });

        await supabase.from('ticket_orders').update({ stripe_session_id: session.id }).eq('id', order.id);
        return NextResponse.json({ redirect: session.url });
      } catch (stripeError) {
        console.error('Stripe-Checkout:', (stripeError as Error)?.message);
        await supabase.from('ticket_orders').update({ status: 'cancelled' }).eq('id', order.id);
        return NextResponse.json({ error: 'paymentError' }, { status: 502 });
      }
    }

    // Ueberweisung oder bar: Zahlungshinweise per Mail, Verein benachrichtigen
    await Promise.allSettled([sendPendingMail(order.id), notifyAdminPending(order.id)]).then((results) => {
      for (const r of results) if (r.status === 'rejected') console.error('Ticket-Mail:', r.reason?.message);
    });

    return NextResponse.json({ redirect: ticketPage });
  } catch (error) {
    console.error('Ticketbestellung:', (error as Error)?.message);
    return NextResponse.json({ error: 'serverError' }, { status: 500 });
  }
}
