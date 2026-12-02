// PayPal direkt (REST, Orders v2) — ohne SDK. Nur auf dem Server verwenden.
//
// Ablauf: Bestellung bei PayPal anlegen -> Kaeufer wird zu PayPal geschickt
// -> kommt zurueck -> wir buchen den Betrag ab ("capture") -> Tickets.
// Erst die erfolgreiche Abbuchung zaehlt als bezahlt.

import type { OrderItem } from '@/lib/tickets';

interface PaypalConfig {
  clientId: string;
  secret: string;
  api: string;
  live: boolean;
}

// Ohne Zugangsdaten wird PayPal gar nicht erst angeboten
export function paypalConfig(): PaypalConfig | null {
  const clientId = (process.env.PAYPAL_CLIENT_ID || '').trim();
  const secret = (process.env.PAYPAL_CLIENT_SECRET || '').trim();
  if (!clientId || !secret) return null;
  // Nur ausdruecklich "live" schaltet auf echtes Geld — alles andere ist Sandbox
  const live = (process.env.PAYPAL_ENV || '').trim().toLowerCase() === 'live';
  return {
    clientId,
    secret,
    live,
    api: live ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com',
  };
}

export class PaypalError extends Error {
  constructor(
    message: string,
    public status: number,
    public issue: string,
  ) {
    super(message);
  }
}

let cachedToken: { value: string; expires: number; clientId: string } | null = null;

async function accessToken(config: PaypalConfig): Promise<string> {
  if (cachedToken && cachedToken.clientId === config.clientId && cachedToken.expires > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const res = await fetch(`${config.api}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) {
    throw new PaypalError('PayPal-Anmeldung fehlgeschlagen', res.status, 'AUTH');
  }
  cachedToken = {
    value: json.access_token,
    expires: Date.now() + (json.expires_in || 300) * 1000,
    clientId: config.clientId,
  };
  return cachedToken.value;
}

async function call<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; requestId?: string },
): Promise<T> {
  const config = paypalConfig();
  if (!config) throw new PaypalError('PayPal ist nicht eingerichtet', 503, 'NOT_CONFIGURED');
  const token = await accessToken(config);
  const res = await fetch(`${config.api}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      // Gleiche Kennung = gleiche Antwort: doppelte Aufrufe buchen nicht doppelt
      ...(init.requestId ? { 'PayPal-Request-Id': init.requestId } : {}),
    },
    body: init.method === 'POST' ? JSON.stringify(init.body ?? {}) : undefined,
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as T & {
    name?: string;
    message?: string;
    details?: { issue?: string }[];
  };
  if (!res.ok) {
    throw new PaypalError(json.message || json.name || 'PayPal-Fehler', res.status, json.details?.[0]?.issue || json.name || '');
  }
  return json;
}

function money(cents: number) {
  return { currency_code: 'EUR', value: (cents / 100).toFixed(2) };
}

interface PaypalOrder {
  id: string;
  status: 'CREATED' | 'SAVED' | 'APPROVED' | 'VOIDED' | 'COMPLETED' | 'PAYER_ACTION_REQUIRED';
  links?: { rel: string; href: string }[];
  purchase_units?: {
    custom_id?: string;
    amount?: { currency_code: string; value: string };
    payments?: {
      captures?: { id: string; status: string; amount?: { currency_code: string; value: string } }[];
    };
  }[];
}

// Legt die Zahlung bei PayPal an und liefert die Adresse, zu der der
// Kaeufer geschickt wird
export async function createPaypalOrder(input: {
  orderId: string;
  code: string;
  amountCents: number;
  items: OrderItem[];
  eventTitle: string;
  locale: 'de' | 'ar';
  returnUrl: string;
  cancelUrl: string;
}): Promise<{ paypalOrderId: string; approveUrl: string }> {
  const order = await call<PaypalOrder>('/v2/checkout/orders', {
    method: 'POST',
    requestId: `order-${input.orderId}`,
    body: {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.code,
          custom_id: input.orderId,
          invoice_id: input.code,
          description: `${input.eventTitle} – ${input.code}`.slice(0, 127),
          amount: { ...money(input.amountCents), breakdown: { item_total: money(input.amountCents) } },
          items: input.items.map((item) => ({
            name: (input.locale === 'ar' && item.name_ar ? item.name_ar : item.name).slice(0, 127),
            quantity: String(item.qty),
            unit_amount: money(item.price_cents),
            category: 'DIGITAL_GOODS',
          })),
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: 'Syrische Gemeinschaft im Saarland',
            // PayPal kennt kein Arabisch fuer Deutschland — dort Englisch
            locale: input.locale === 'ar' ? 'en-DE' : 'de-DE',
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            return_url: input.returnUrl,
            cancel_url: input.cancelUrl,
          },
        },
      },
    },
  });

  const approveUrl = order.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href;
  if (!order.id || !approveUrl) throw new PaypalError('PayPal lieferte keinen Zahlungslink', 502, 'NO_LINK');
  return { paypalOrderId: order.id, approveUrl };
}

export type PaypalPayment =
  // Geld ist da
  | { state: 'paid'; captureId: string }
  // Kaeufer hat (noch) nicht zugestimmt
  | { state: 'open' }
  // Zahlung haengt bei PayPal (z. B. Pruefung) — spaeter erneut fragen
  | { state: 'pending' }
  | { state: 'failed'; reason: string };

function readCapture(order: PaypalOrder, expect: { orderId: string; amountCents: number }): PaypalPayment {
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (!capture) return { state: 'open' };
  // Nur gelten lassen, was wirklich zu unserer Bestellung gehoert
  if (unit?.custom_id && unit.custom_id !== expect.orderId) return { state: 'failed', reason: 'fremde Bestellung' };
  if (capture.status === 'PENDING') return { state: 'pending' };
  if (capture.status !== 'COMPLETED') return { state: 'failed', reason: capture.status };
  const amount = capture.amount;
  if (!amount || amount.currency_code !== 'EUR' || Math.round(Number(amount.value) * 100) !== expect.amountCents) {
    return { state: 'failed', reason: 'Betrag stimmt nicht' };
  }
  return { state: 'paid', captureId: capture.id };
}

// Stand bei PayPal abfragen und — wenn der Kaeufer zugestimmt hat — den
// Betrag abbuchen. Gefahrlos mehrfach aufrufbar.
export async function settlePaypalOrder(
  paypalOrderId: string,
  expect: { orderId: string; amountCents: number },
  opts: { capture: boolean },
): Promise<PaypalPayment> {
  const id = encodeURIComponent(paypalOrderId);
  const current = await call<PaypalOrder>(`/v2/checkout/orders/${id}`, { method: 'GET' });

  if (current.status === 'COMPLETED') return readCapture(current, expect);
  if (current.status === 'VOIDED') return { state: 'failed', reason: 'VOIDED' };
  if (current.status !== 'APPROVED' || !opts.capture) return { state: 'open' };

  try {
    const captured = await call<PaypalOrder>(`/v2/checkout/orders/${id}/capture`, {
      method: 'POST',
      requestId: `capture-${expect.orderId}`,
    });
    return readCapture(captured, expect);
  } catch (error) {
    // Ein paralleler Aufruf war schneller: Ergebnis einfach nachlesen
    if (error instanceof PaypalError && error.issue === 'ORDER_ALREADY_CAPTURED') {
      return readCapture(await call<PaypalOrder>(`/v2/checkout/orders/${id}`, { method: 'GET' }), expect);
    }
    // Karte abgelehnt o. Ae.: Kaeufer kann es bei PayPal erneut versuchen
    if (error instanceof PaypalError && error.issue === 'INSTRUMENT_DECLINED') return { state: 'open' };
    throw error;
  }
}

// Volle Erstattung der Abbuchung
export async function refundPaypalCapture(captureId: string, orderId: string): Promise<void> {
  await call(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
    method: 'POST',
    requestId: `refund-${orderId}`,
  });
}
