import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { TicketView } from "@/components/ticket-view"
import { ticketQrUrl } from "@/lib/tickets"
import { getAuthUser, hasPermission } from "@/lib/auth"

// Vorschau der Ticket-Seite mit Beispieldaten. Auf der echten Seite sehen sie
// nur angemeldete Admins, alle anderen bekommen "nicht gefunden".
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Ticket-Vorschau",
  robots: { index: false, follow: false },
}

const ORDER_ID = "00000000-0000-4000-8000-000000000000"

export default async function TicketPreviewPage() {
  // Online nur fuer angemeldete Admins mit Ticket-Recht, lokal fuer jeden
  if (process.env.NODE_ENV === "production") {
    const user = await getAuthUser()
    if (!user || !hasPermission(user, "tickets")) notFound()
  }

  const types = [
    { id: "00000000-0000-4000-8000-0000000000a1", name: "Erwachsene", name_ar: "بالغون", price_cents: 1500, qty: 2 },
    { id: "00000000-0000-4000-8000-0000000000a2", name: "Kinder", name_ar: "أطفال", price_cents: 500, qty: 1 },
  ]
  const tickets = types.flatMap((type) => Array.from({ length: type.qty }, () => type))

  return (
    <TicketView
      order={{
        id: ORDER_ID,
        code: "T-7K3F9Q",
        buyer_name: "Max Mustermann",
        method: "paypal",
        status: "paid",
        amount_cents: 3500,
        items: types.map((t) => ({ type_id: t.id, name: t.name, name_ar: t.name_ar, price_cents: t.price_cents, qty: t.qty })),
        expires_at: null,
        access_key: "vorschau",
      }}
      event={{ id: ORDER_ID, title: "Sommerfest 2027 (Beispiel)", title_ar: "المهرجان الصيفي 2027 (مثال)", date: "2027-07-10" }}
      tickets={tickets.map((type, i) => {
        const id = `00000000-0000-4000-8000-00000000000${i + 1}`
        return {
          id,
          order_id: ORDER_ID,
          event_id: ORDER_ID,
          type_name: type.name,
          type_name_ar: type.name_ar,
          holder_name: "Max Mustermann",
          nr: 41 + i,
          ref: `T-7K3F9Q-0${i + 1}`,
          status: "valid" as const,
          // Das zweite Ticket zeigt, wie ein bereits gescanntes aussieht
          checked_in_at: i === 1 ? "2027-07-10T16:05:00Z" : null,
          qr: ticketQrUrl("https://www.sygs.de", id),
        }
      })}
      bank={null}
    />
  )
}
