import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getSupabase } from "@/lib/supabase"
import { bankDetails, baseUrl, keyMatches, syncOnlineOrder } from "@/lib/tickets-server"
import { effectiveStatus, ticketQrUrl, type Ticket, type TicketOrder } from "@/lib/tickets"
import { TicketView } from "@/components/ticket-view"

// Persoenliche Ticket-Seite. Erreichbar nur ueber den Link mit Schluessel
// aus der Mail bzw. der Weiterleitung nach dem Kauf.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Tickets",
  robots: { index: false, follow: false },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ k?: string; paid?: string }>
}

export default async function TicketPage({ params, searchParams }: Props) {
  const { id } = await params
  const { k = "" } = await searchParams
  if (!UUID.test(id)) notFound()

  const supabase = getSupabase()
  const load = () => supabase.from("ticket_orders").select("*").eq("id", id).maybeSingle()

  let { data: order } = await load()
  if (!order || !keyMatches(order.access_key, k)) notFound()

  // Zurueck von PayPal (jetzt wird abgebucht) oder von Stripe (Webhook
  // vielleicht noch unterwegs): selbst nachfragen
  if (order.status === "pending" && (order.paypal_order_id || order.stripe_session_id)) {
    await syncOnlineOrder(order)
    order = (await load()).data || order
  }

  const [{ data: event }, { data: tickets }] = await Promise.all([
    supabase.from("events").select("id, title, title_ar, date").eq("id", order.event_id).maybeSingle(),
    supabase.from("tickets").select("*").eq("order_id", id).order("nr"),
  ])

  const typed = order as TicketOrder & { access_key: string }
  const status = effectiveStatus(typed)
  const base = baseUrl()

  return (
    <TicketView
      order={{
        id: typed.id,
        code: typed.code,
        buyer_name: typed.buyer_name,
        method: typed.method,
        status,
        amount_cents: typed.amount_cents,
        items: typed.items,
        expires_at: typed.expires_at,
        access_key: typed.access_key,
      }}
      event={event || { id: typed.event_id, title: "", title_ar: "", date: "" }}
      tickets={((tickets || []) as Ticket[]).map((t) => ({ ...t, qr: ticketQrUrl(base, t.id) }))}
      bank={status === "pending" && typed.method === "transfer" ? bankDetails() : null}
    />
  )
}
