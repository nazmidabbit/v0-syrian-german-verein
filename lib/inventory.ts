// Lagerfuehrung: Kategorien, Buchungsarten und gemeinsame Typen.
// Wird von Client (Admin-Seite /admin/lager) und Server (API) genutzt.

export const INVENTORY_CATEGORIES = [
  'getraenke',
  'lebensmittel',
  'geschirr',
  'technik',
  'moebel',
  'deko',
  'buero',
  'sonstiges',
] as const;

export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

// Admin-Oberflaeche ist durchgaengig deutsch (wie die uebrigen Admin-Seiten)
export const INVENTORY_CATEGORY_LABELS: Record<InventoryCategory, string> = {
  getraenke: 'Getränke',
  lebensmittel: 'Lebensmittel',
  geschirr: 'Geschirr & Besteck',
  technik: 'Technik',
  moebel: 'Möbel & Zelte',
  deko: 'Dekoration',
  buero: 'Büromaterial',
  sonstiges: 'Sonstiges',
};

export function categoryLabel(category: string): string {
  return INVENTORY_CATEGORY_LABELS[category as InventoryCategory] || category;
}

// Vorschlaege fuer die Einheit; freie Eingabe bleibt moeglich
export const INVENTORY_UNIT_SUGGESTIONS = [
  'Stück',
  'Kiste',
  'Flasche',
  'Packung',
  'Karton',
  'Rolle',
  'Set',
  'kg',
  'Liter',
];

export const MOVEMENT_TYPES = ['in', 'out', 'transfer'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_TYPE_LABELS: Record<MovementType, string> = {
  in: 'Zugang',
  out: 'Abgang',
  transfer: 'Umlagerung',
};

export interface InventoryLocation {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
}

export interface StockEntry {
  location_id: string;
  quantity: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  name_ar: string;
  category: string;
  unit: string;
  min_quantity: number;
  note: string;
  is_active: boolean;
  // Bestand je Lagerort und Summe ueber alle Lagerorte
  stock: StockEntry[];
  total: number;
}

export interface InventoryEvent {
  id: string;
  title: string;
  date: string;
}

export interface InventoryMovement {
  id: string;
  type: MovementType;
  quantity: number;
  note: string;
  created_at: string;
  user_name: string;
  item: { id: string; name: string; unit: string } | null;
  from_location: { id: string; name: string } | null;
  to_location: { id: string; name: string } | null;
  event: { id: string; title: string; date: string } | null;
}

export interface EventNeed {
  id: string;
  event_id: string;
  item_id: string;
  quantity: number;
  note: string;
  // Fuer diese Veranstaltung bereits entnommen (Abgaenge minus Rueckgaben)
  taken: number;
}

// Unter Mindestbestand? (0 = keine Warnung gewuenscht)
export function isLowStock(item: Pick<InventoryItem, 'total' | 'min_quantity'>): boolean {
  return item.min_quantity > 0 && item.total < item.min_quantity;
}

// 12 / 2,5 / 1.200 - ohne ueberfluessige Nachkommastellen
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(value);
}

export function formatEventDate(date: string): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Berlin',
  });
}
