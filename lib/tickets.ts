// Gemeinsame Typen und Helfer fuer den Ticketverkauf — laeuft in Browser und
// Server. Alles, was Geheimnisse oder Stripe braucht, steht in tickets-server.ts.

export type TicketMethod = "paypal" | "online" | "transfer" | "cash"
export type OrderMethod = TicketMethod | "free"
export type OrderStatus = "pending" | "paid" | "cancelled" | "expired"

export const ALL_METHODS: TicketMethod[] = ["paypal", "online", "transfer", "cash"]

// Zahlarten, bei denen das Ticket sofort nach der Zahlung kommt
export function isInstantMethod(method: string): boolean {
  return method === "paypal" || method === "online"
}

export interface TicketType {
  id: string
  event_id: string
  name: string
  name_ar: string
  description: string
  description_ar: string
  price_cents: number
  capacity: number | null
  max_per_order: number
  sort: number
  is_active: boolean
}

export interface OrderItem {
  type_id: string
  name: string
  name_ar: string
  price_cents: number
  qty: number
}

export interface TicketOrder {
  id: string
  event_id: string
  code: string
  buyer_name: string
  buyer_email: string
  buyer_phone: string
  locale: "de" | "ar"
  method: OrderMethod
  status: OrderStatus
  amount_cents: number
  items: OrderItem[]
  expires_at: string | null
  paid_at: string | null
  confirmed_by: string
  cancelled_at: string | null
  refunded: boolean
  admin_note: string
  created_at: string
}

export interface Ticket {
  id: string
  order_id: string
  event_id: string
  type_name: string
  type_name_ar: string
  holder_name: string
  nr: number
  // Referenznummer, z. B. T-7K3F9Q-01
  ref: string
  status: "valid" | "cancelled"
  checked_in_at: string | null
}

export function formatPrice(cents: number, locale: "de" | "ar" = "de"): string {
  if (cents === 0) return locale === "ar" ? "مجاناً" : "kostenlos"
  return new Intl.NumberFormat(locale === "ar" ? "ar-SY-u-nu-latn" : "de-DE", {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100)
}

// Eine noch offene Bestellung, deren Reservierung abgelaufen ist, gilt als
// verfallen — auch wenn der Status in der Datenbank noch "pending" sagt.
export function effectiveStatus(order: Pick<TicketOrder, "status" | "expires_at">): OrderStatus {
  if (order.status === "pending" && order.expires_at && new Date(order.expires_at).getTime() < Date.now()) {
    return "expired"
  }
  return order.status
}

// Adresse im QR-Code: die Einlass-Seite mit der Ticket-ID. Wer den Code mit
// der normalen Handykamera scannt, landet direkt in der Einlasskontrolle.
export function ticketQrUrl(baseUrl: string, ticketId: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/admin/einlass?t=${ticketId}`
}

export function ticketPagePath(orderId: string, accessKey: string): string {
  return `/tickets/${orderId}?k=${accessKey}`
}
