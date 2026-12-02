-- Ticketverkauf fuer Veranstaltungen: Ticketarten, Bestellungen, Tickets
-- mit QR-Code. Bezahlt wird mit PayPal, online (Stripe), per Ueberweisung oder bar —
-- die beiden letzten bestaetigt ein Admin von Hand.
-- Im Supabase Dashboard (SQL Editor) ausfuehren. Mehrfach ausfuehrbar.

-- 1) Ticketverkauf je Veranstaltung ein- und ausschalten
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS tickets_enabled BOOLEAN NOT NULL DEFAULT false,
  -- Welche Zahlarten angeboten werden: online, transfer, cash
  -- (paypal, online, transfer, cash)
  ADD COLUMN IF NOT EXISTS ticket_methods TEXT[] NOT NULL DEFAULT ARRAY['paypal','transfer']::TEXT[],
  -- NULL = Verkauf bis zum Beginn der Veranstaltung
  ADD COLUMN IF NOT EXISTS tickets_close_at TIMESTAMPTZ;

-- 2) Ticketarten (Erwachsene, Kinder, Mitglieder …)
CREATE TABLE IF NOT EXISTS public.ticket_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_ar TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  description_ar TEXT NOT NULL DEFAULT '',
  -- Preis in Cent; 0 = kostenlos
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0 AND price_cents <= 1000000),
  -- NULL = unbegrenzt
  capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
  max_per_order INTEGER NOT NULL DEFAULT 10 CHECK (max_per_order BETWEEN 1 AND 50),
  sort INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_types_event ON public.ticket_types (event_id, sort);

-- 3) Bestellungen. Eine Veranstaltung mit Bestellungen laesst sich nicht
-- loeschen (RESTRICT) — sonst verschwaenden bezahlte Tickets samt Beleg.
CREATE TABLE IF NOT EXISTS public.ticket_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  -- Kurzer Code fuer Verwendungszweck und Rueckfragen, z. B. T-7K3F9Q
  code TEXT NOT NULL UNIQUE,
  -- Geheimer Schluessel fuer den Link zur Ticket-Seite
  access_key TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  buyer_phone TEXT NOT NULL DEFAULT '',
  locale TEXT NOT NULL DEFAULT 'de' CHECK (locale IN ('de','ar')),
  method TEXT NOT NULL CHECK (method IN ('paypal','online','transfer','cash','free')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  -- Momentaufnahme der Positionen: [{type_id, name, name_ar, price_cents, qty}]
  items JSONB NOT NULL,
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent TEXT,
  -- PayPal: Kennung der Zahlung und der Abbuchung (fuer Erstattungen)
  paypal_order_id TEXT UNIQUE,
  paypal_capture_id TEXT,
  -- Reservierung verfaellt danach (Stripe: 30 Min., Ueberweisung: 7 Tage)
  expires_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  confirmed_by TEXT NOT NULL DEFAULT '',
  cancelled_at TIMESTAMPTZ,
  refunded BOOLEAN NOT NULL DEFAULT false,
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_orders_event ON public.ticket_orders (event_id, status, created_at DESC);

-- 4) Einzelne Tickets — die ID steht im QR-Code
CREATE TABLE IF NOT EXISTS public.tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.ticket_orders(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  ticket_type_id UUID REFERENCES public.ticket_types(id) ON DELETE SET NULL,
  type_name TEXT NOT NULL,
  type_name_ar TEXT NOT NULL DEFAULT '',
  holder_name TEXT NOT NULL,
  -- Laufende Nummer je Veranstaltung, steht gross auf dem Ticket
  nr INTEGER NOT NULL,
  -- Referenznummer: Bestellcode + Position, z. B. T-7K3F9Q-01
  ref TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','cancelled')),
  checked_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, nr)
);
CREATE INDEX IF NOT EXISTS idx_tickets_order ON public.tickets (order_id);
CREATE INDEX IF NOT EXISTS idx_tickets_event ON public.tickets (event_id, status);

-- Nur der Server (Service-Role) greift zu
ALTER TABLE public.ticket_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;

-- 5) Bestellung anlegen und Plaetze reservieren — in einem Schritt.
-- Die Sperre je Veranstaltung verhindert, dass zwei gleichzeitige Kaeufe
-- denselben letzten Platz bekommen.
CREATE OR REPLACE FUNCTION public.create_ticket_order(
  p_event_id UUID,
  p_items JSONB,          -- [{type_id, qty}]
  p_buyer_name TEXT,
  p_buyer_email TEXT,
  p_buyer_phone TEXT,
  p_locale TEXT,
  p_method TEXT,
  p_code TEXT,
  p_access_key TEXT,
  p_expires_at TIMESTAMPTZ
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_item JSONB;
  v_type public.ticket_types%ROWTYPE;
  v_qty INTEGER;
  v_taken INTEGER;
  v_total INTEGER := 0;
  v_snapshot JSONB := '[]'::JSONB;
  v_order public.ticket_orders%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('tickets:' || p_event_id::TEXT));

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'qty')::INTEGER;
    IF v_qty IS NULL OR v_qty < 1 THEN CONTINUE; END IF;

    SELECT * INTO v_type FROM public.ticket_types
      WHERE id = (v_item->>'type_id')::UUID AND event_id = p_event_id AND is_active;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'unknownType');
    END IF;
    IF v_qty > v_type.max_per_order THEN
      RETURN jsonb_build_object('error', 'tooMany', 'type_id', v_type.id);
    END IF;

    IF v_type.capacity IS NOT NULL THEN
      -- Bezahlt oder noch reserviert zaehlt als vergeben
      SELECT COALESCE(SUM((i->>'qty')::INTEGER), 0) INTO v_taken
        FROM public.ticket_orders o, jsonb_array_elements(o.items) i
        WHERE o.event_id = p_event_id
          AND i->>'type_id' = v_type.id::TEXT
          AND (o.status = 'paid'
               OR (o.status = 'pending' AND (o.expires_at IS NULL OR o.expires_at > now())));
      IF v_taken + v_qty > v_type.capacity THEN
        RETURN jsonb_build_object('error', 'soldOut', 'type_id', v_type.id,
                                  'left', GREATEST(v_type.capacity - v_taken, 0));
      END IF;
    END IF;

    v_total := v_total + v_qty * v_type.price_cents;
    v_snapshot := v_snapshot || jsonb_build_array(jsonb_build_object(
      'type_id', v_type.id, 'name', v_type.name, 'name_ar', v_type.name_ar,
      'price_cents', v_type.price_cents, 'qty', v_qty));
  END LOOP;

  IF jsonb_array_length(v_snapshot) = 0 THEN
    RETURN jsonb_build_object('error', 'empty');
  END IF;

  INSERT INTO public.ticket_orders
    (event_id, code, access_key, buyer_name, buyer_email, buyer_phone, locale,
     method, amount_cents, items, expires_at)
  VALUES
    (p_event_id, p_code, p_access_key, p_buyer_name, lower(p_buyer_email), p_buyer_phone, p_locale,
     CASE WHEN v_total = 0 THEN 'free' ELSE p_method END, v_total, v_snapshot,
     CASE WHEN v_total = 0 THEN NULL ELSE p_expires_at END)
  RETURNING * INTO v_order;

  RETURN jsonb_build_object('order', to_jsonb(v_order));
END;
$$;

-- 6) Bestellung als bezahlt markieren und Tickets ausstellen.
-- Mehrfach aufrufbar: Webhook, Rueckkehr von Stripe und Admin koennen sich
-- ueberschneiden — Tickets entstehen trotzdem nur einmal.
-- Liefert true, wenn die Tickets bei diesem Aufruf ausgestellt wurden.
CREATE OR REPLACE FUNCTION public.issue_tickets(
  p_order_id UUID,
  p_confirmed_by TEXT,
  p_payment_intent TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
  v_order public.ticket_orders%ROWTYPE;
  v_item JSONB;
  v_next INTEGER;
  v_pos INTEGER := 0;
  i INTEGER;
BEGIN
  SELECT * INTO v_order FROM public.ticket_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status = 'paid' OR v_order.status = 'cancelled' THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('tickets:' || v_order.event_id::TEXT));
  SELECT COALESCE(MAX(nr), 0) + 1 INTO v_next FROM public.tickets WHERE event_id = v_order.event_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.items) LOOP
    FOR i IN 1..(v_item->>'qty')::INTEGER LOOP
      v_pos := v_pos + 1;
      INSERT INTO public.tickets (order_id, event_id, ticket_type_id, type_name, type_name_ar, holder_name, nr, ref)
      VALUES (v_order.id, v_order.event_id,
              (SELECT id FROM public.ticket_types WHERE id = (v_item->>'type_id')::UUID),
              v_item->>'name', COALESCE(v_item->>'name_ar', ''), v_order.buyer_name, v_next,
              v_order.code || '-' || lpad(v_pos::TEXT, GREATEST(2, length(v_pos::TEXT)), '0'));
      v_next := v_next + 1;
    END LOOP;
  END LOOP;

  UPDATE public.ticket_orders
     SET status = 'paid', paid_at = now(), confirmed_by = COALESCE(p_confirmed_by, ''),
         stripe_payment_intent = COALESCE(p_payment_intent, stripe_payment_intent)
   WHERE id = v_order.id;

  RETURN true;
END;
$$;

-- Funktionen nur fuer den Server, nicht fuer anonyme Aufrufer
REVOKE ALL ON FUNCTION public.create_ticket_order(UUID, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.issue_tickets(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
