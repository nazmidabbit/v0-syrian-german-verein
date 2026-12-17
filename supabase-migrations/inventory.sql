-- Lagerfuehrung: Artikel, Lagerorte, Bestand je Lagerort, Buchungen mit
-- Benutzer und Bedarfslisten je Veranstaltung.
-- Im Supabase Dashboard (SQL Editor) ausfuehren. Mehrfach ausfuehrbar.

-- 1) Lagerorte (z. B. "Keller Vereinsheim", "Garage", "Regal 3")
CREATE TABLE IF NOT EXISTS public.inventory_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  -- Inaktive Lagerorte stehen bei neuen Buchungen nicht mehr zur Auswahl
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_locations_name
  ON public.inventory_locations (lower(name));

-- 2) Artikel (Stammdaten). Die Kategorien prueft die Anwendung (lib/inventory.ts),
-- damit neue Kategorien keine Migration brauchen.
CREATE TABLE IF NOT EXISTS public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  name_ar TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'sonstiges',
  unit TEXT NOT NULL DEFAULT 'Stück',
  -- Mindestbestand: darunter wird der Artikel als "nachbestellen" markiert (0 = keine Warnung)
  min_quantity NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_quantity >= 0),
  note TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_items_name
  ON public.inventory_items (lower(name));

-- 3) Aktueller Bestand je Artikel und Lagerort. Wird ausschliesslich von
-- inventory_book() gepflegt; Zeilen mit Bestand 0 werden entfernt.
CREATE TABLE IF NOT EXISTS public.inventory_stock (
  item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.inventory_locations(id) ON DELETE RESTRICT,
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_stock_location ON public.inventory_stock (location_id);

-- 4) Buchungen (Protokoll): wer hat wann was wohin gebucht.
--    in       = Zugang (Einkauf, Spende, Rueckgabe nach einer Veranstaltung)
--    out      = Abgang (Verbrauch, Entnahme fuer eine Veranstaltung, Verlust)
--    transfer = Umlagerung zwischen zwei Lagerorten
CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('in','out','transfer')),
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  from_location_id UUID REFERENCES public.inventory_locations(id) ON DELETE RESTRICT,
  to_location_id UUID REFERENCES public.inventory_locations(id) ON DELETE RESTRICT,
  -- Optional: fuer welche Veranstaltung wurde gebucht
  event_id UUID REFERENCES public.events(id) ON DELETE SET NULL,
  -- Wer gebucht hat. Der Name wird zusaetzlich festgehalten, damit das
  -- Protokoll lesbar bleibt, wenn das Konto spaeter geloescht wird.
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movements_locations CHECK (
    (type = 'in' AND from_location_id IS NULL AND to_location_id IS NOT NULL) OR
    (type = 'out' AND from_location_id IS NOT NULL AND to_location_id IS NULL) OR
    (type = 'transfer' AND from_location_id IS NOT NULL AND to_location_id IS NOT NULL
       AND from_location_id <> to_location_id)
  )
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_created ON public.inventory_movements (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_item ON public.inventory_movements (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_event ON public.inventory_movements (event_id);

-- 5) Bedarf je Veranstaltung: welcher Artikel wird in welcher Menge gebraucht
CREATE TABLE IF NOT EXISTS public.event_item_needs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, item_id)
);

-- 6) RLS aktivieren - alle Zugriffe laufen ausschliesslich ueber Service-Role in den API-Routen
ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_item_needs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_locations, public.inventory_items, public.inventory_stock,
  public.inventory_movements, public.event_item_needs FROM anon, authenticated;

-- 7) Buchen: Bestand aendern und Protokollzeile schreiben - in einem Schritt.
-- Die Sperre je Artikel verhindert, dass zwei gleichzeitige Entnahmen
-- denselben Restbestand zweimal ausbuchen.
-- Liefert {"id": ...} oder {"error": "...", ...} (siehe app/api/admin/lager/movements).
CREATE OR REPLACE FUNCTION public.inventory_book(
  p_item_id UUID,
  p_type TEXT,
  p_quantity NUMERIC,
  p_from UUID,
  p_to UUID,
  p_event_id UUID,
  p_user_id UUID,
  p_user_name TEXT,
  p_note TEXT
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_quantity NUMERIC(12,2) := round(p_quantity, 2);
  v_available NUMERIC(12,2);
  v_id UUID;
BEGIN
  IF v_quantity IS NULL OR v_quantity <= 0 THEN
    RETURN jsonb_build_object('error', 'quantity');
  END IF;
  IF p_type NOT IN ('in', 'out', 'transfer') THEN
    RETURN jsonb_build_object('error', 'type');
  END IF;
  IF (p_type IN ('out', 'transfer') AND p_from IS NULL)
     OR (p_type IN ('in', 'transfer') AND p_to IS NULL)
     OR (p_type = 'transfer' AND p_from = p_to) THEN
    RETURN jsonb_build_object('error', 'location');
  END IF;

  -- Nicht benoetigte Seite leeren, damit die Protokollzeile eindeutig ist
  IF p_type = 'in' THEN p_from := NULL; END IF;
  IF p_type = 'out' THEN p_to := NULL; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('inventory:' || p_item_id::TEXT));

  IF NOT EXISTS (SELECT 1 FROM public.inventory_items WHERE id = p_item_id) THEN
    RETURN jsonb_build_object('error', 'item');
  END IF;

  IF p_from IS NOT NULL THEN
    SELECT quantity INTO v_available FROM public.inventory_stock
      WHERE item_id = p_item_id AND location_id = p_from;
    v_available := COALESCE(v_available, 0);
    IF v_available < v_quantity THEN
      RETURN jsonb_build_object('error', 'insufficient', 'available', v_available);
    END IF;
    IF v_available = v_quantity THEN
      DELETE FROM public.inventory_stock WHERE item_id = p_item_id AND location_id = p_from;
    ELSE
      UPDATE public.inventory_stock
         SET quantity = quantity - v_quantity, updated_at = now()
       WHERE item_id = p_item_id AND location_id = p_from;
    END IF;
  END IF;

  IF p_to IS NOT NULL THEN
    INSERT INTO public.inventory_stock (item_id, location_id, quantity)
    VALUES (p_item_id, p_to, v_quantity)
    ON CONFLICT (item_id, location_id)
    DO UPDATE SET quantity = public.inventory_stock.quantity + EXCLUDED.quantity, updated_at = now();
  END IF;

  INSERT INTO public.inventory_movements
    (item_id, type, quantity, from_location_id, to_location_id, event_id, user_id, user_name, note)
  VALUES
    (p_item_id, p_type, v_quantity, p_from, p_to, p_event_id, p_user_id,
     COALESCE(p_user_name, ''), COALESCE(p_note, ''))
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id);
END;
$$;

-- Funktion nur fuer den Server, nicht fuer anonyme Aufrufer
REVOKE ALL ON FUNCTION public.inventory_book(UUID, TEXT, NUMERIC, UUID, UUID, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
