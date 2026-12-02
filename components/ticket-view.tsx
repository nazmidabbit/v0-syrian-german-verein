"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import QRCode from "qrcode"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { useLanguage } from "@/components/language-provider"
import { formatPrice, isInstantMethod, type OrderItem, type OrderMethod, type OrderStatus, type Ticket } from "@/lib/tickets"
import { cardFileName, renderCard, shareImage } from "@/lib/participant-card"
import { ArrowLeft, Banknote, CalendarDays, CheckCircle2, Clock, Download, Landmark, Loader2, Ticket as TicketIcon, XCircle } from "lucide-react"

interface ViewProps {
  order: {
    id: string
    code: string
    buyer_name: string
    method: OrderMethod
    status: OrderStatus
    amount_cents: number
    items: OrderItem[]
    expires_at: string | null
    access_key: string
  }
  event: { id: string; title: string; title_ar: string; date: string }
  tickets: (Ticket & { qr: string })[]
  bank: { holder: string; iban: string; bic: string } | null
}

function TicketCard({
  ticket,
  event,
  buyer,
  index,
  count,
}: {
  ticket: Ticket & { qr: string }
  event: ViewProps["event"]
  buyer: string
  // Position innerhalb der Bestellung: "Ticket 2 von 4"
  index: number
  count: number
}) {
  const { t, locale } = useLanguage()
  const [src, setSrc] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    QRCode.toDataURL(ticket.qr, { width: 480, margin: 1, errorCorrectionLevel: "M" })
      .then(setSrc)
      .catch(() => setSrc(""))
  }, [ticket.qr])

  const typeName = locale === "ar" && ticket.type_name_ar ? ticket.type_name_ar : ticket.type_name
  const cancelled = ticket.status === "cancelled"

  const save = async () => {
    setSaving(true)
    try {
      const data = {
        url: ticket.qr,
        nr: String(ticket.nr),
        name: buyer,
        nameAr: "",
        meta: [ticket.ref, ticket.type_name, ticket.type_name_ar].filter(Boolean),
        eventTitle: event.title,
        eventTitleAr: event.title_ar,
        eventDate: event.date
          ? new Date(event.date).toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" })
          : "",
      }
      const blob = await renderCard(data)
      if (blob) await shareImage(blob, cardFileName({ nr: data.nr, name: "Ticket" }), event.title)
    } finally {
      setSaving(false)
    }
  }

  const tt = t.tickets
  const eventTitle = locale === "ar" && event.title_ar ? event.title_ar : event.title
  const dateText = event.date
    ? new Date(event.date).toLocaleDateString(locale === "ar" ? "ar-SY-u-nu-latn" : "de-DE", {
        weekday: "short",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : ""
  const state = cancelled ? "cancelled" : ticket.checked_in_at ? "used" : "valid"
  const badge = {
    valid: { label: tt.ticketValid, className: "bg-white/20 text-white" },
    used: { label: tt.checkedIn, className: "bg-amber-300 text-amber-950" },
    cancelled: { label: tt.ticketCancelled, className: "bg-red-500 text-white" },
  }[state]

  return (
    <article
      className={`relative overflow-hidden rounded-3xl bg-white text-neutral-900 shadow-xl shadow-primary/10 ring-1 ring-black/5 ${
        cancelled ? "opacity-60 grayscale" : ""
      }`}
    >
      {/* Kopf: Veranstaltung */}
      <header className="relative bg-gradient-to-br from-primary via-primary to-emerald-900 px-6 pt-5 pb-7 text-white">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/80">
            <TicketIcon className="h-3.5 w-3.5" />
            {tt.ticketOf.replace("{i}", String(index)).replace("{n}", String(count))}
          </span>
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${badge.className}`}>{badge.label}</span>
        </div>
        <h3 className="mt-3 text-xl font-bold leading-snug text-balance">{eventTitle}</h3>
        {dateText && (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-white/85">
            <CalendarDays className="h-4 w-4" />
            {dateText}
          </p>
        )}
      </header>

      {/* Angaben */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-6 pt-5">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{tt.ticketHolder}</p>
          <p className="truncate font-semibold">{buyer}</p>
        </div>
        <div className="min-w-0 text-end">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{tt.ticketType}</p>
          <p className="truncate font-semibold">{typeName}</p>
        </div>
      </div>

      {/* Abrisskante */}
      <div className="relative my-5" aria-hidden="true">
        <div className="mx-6 border-t-2 border-dashed border-neutral-300" />
        <span className="absolute -start-3.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-background shadow-inner" />
        <span className="absolute -end-3.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-background shadow-inner" />
      </div>

      {/* QR-Code und Referenznummer */}
      <div className="px-6 pb-6 text-center">
        <div className="mx-auto flex aspect-square w-full max-w-[230px] items-center justify-center rounded-2xl border border-neutral-200 bg-white p-3">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={`QR ${ticket.ref}`} className="h-full w-full" />
          ) : (
            <Loader2 className="h-8 w-8 animate-spin text-neutral-400" />
          )}
        </div>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{tt.reference}</p>
        <p className="font-mono text-lg font-bold tracking-widest text-neutral-900" dir="ltr">
          {ticket.ref}
        </p>
        <p className="mt-0.5 text-sm text-neutral-500">
          {tt.ticketNumber} <span dir="ltr">#{ticket.nr}</span>
        </p>
        {state === "valid" && (
          <Button variant="outline" size="sm" className="mt-4 gap-2" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {tt.saveImage}
          </Button>
        )}
      </div>
    </article>
  )
}

export function TicketView({ order, event, tickets, bank }: ViewProps) {
  const { t, locale } = useLanguage()
  const tt = t.tickets
  const router = useRouter()

  const title = locale === "ar" && event.title_ar ? event.title_ar : event.title
  const waitingOnline = order.status === "pending" && isInstantMethod(order.method)

  // Nach der Rueckkehr von PayPal bzw. Stripe auf die Bestaetigung warten
  useEffect(() => {
    if (!waitingOnline) return
    let tries = 0
    const timer = window.setInterval(async () => {
      tries++
      try {
        const res = await fetch(`/api/tickets/order/${order.id}?k=${encodeURIComponent(order.access_key)}`)
        const json = await res.json()
        if (json.status && json.status !== "pending") {
          window.clearInterval(timer)
          router.refresh()
        }
      } catch {
        // naechster Versuch
      }
      if (tries > 60) window.clearInterval(timer)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [waitingOnline, order.id, order.access_key, router])

  const dateText = event.date
    ? new Date(event.date).toLocaleDateString(locale === "ar" ? "ar-SY-u-nu-latn" : "de-DE", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : ""

  const until = order.expires_at
    ? new Date(order.expires_at).toLocaleDateString(locale === "ar" ? "ar-SY-u-nu-latn" : "de-DE")
    : ""

  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-4 py-2 border-b border-border last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold text-end break-all" dir="ltr">
        {value}
      </span>
    </div>
  )

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 pt-20">
        <section className="py-10 px-4 sm:px-6 bg-gradient-to-b from-white to-primary/10">
          <div className="max-w-3xl mx-auto">
            <Link
              href={`/veranstaltungen/${event.id}`}
              className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary mb-6"
            >
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              {tt.toEvent}
            </Link>
            <div className="flex items-center gap-2 text-primary mb-2">
              <TicketIcon className="h-5 w-5" />
              <span className="text-sm font-semibold">
                {tt.orderCode}: <span dir="ltr">{order.code}</span>
              </span>
            </div>
            <h1 className="text-3xl md:text-4xl font-bold text-foreground">{title}</h1>
            {dateText && <p className="text-muted-foreground mt-1">{dateText}</p>}
          </div>
        </section>

        <section className="py-8 px-4 sm:px-6">
          <div className="max-w-3xl mx-auto space-y-6">
            {/* Bestellte Positionen */}
            <div className="rounded-2xl border border-border p-5">
              {order.items.map((item) => (
                <div key={item.type_id} className="flex justify-between py-1">
                  <span>
                    {item.qty} × {locale === "ar" && item.name_ar ? item.name_ar : item.name}
                  </span>
                  <span className="tabular-nums" dir="ltr">
                    {formatPrice(item.price_cents * item.qty, locale)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between pt-2 mt-2 border-t border-border font-bold">
                <span>{tt.total}</span>
                <span className="tabular-nums" dir="ltr">
                  {formatPrice(order.amount_cents, locale)}
                </span>
              </div>
            </div>

            {order.status === "paid" && (
              <>
                <div className="flex items-start gap-3 rounded-2xl bg-green-50 text-green-900 p-5 dark:bg-green-900/30 dark:text-green-100">
                  <CheckCircle2 className="h-6 w-6 flex-shrink-0" />
                  <div>
                    <p className="font-bold">{tt.yourTickets}</p>
                    <p className="text-sm">{tt.showAtEntrance}</p>
                  </div>
                </div>
                <div className="grid gap-6 sm:grid-cols-2">
                  {tickets.map((ticket, i) => (
                    <TicketCard
                      key={ticket.id}
                      ticket={ticket}
                      event={event}
                      buyer={order.buyer_name}
                      index={i + 1}
                      count={tickets.length}
                    />
                  ))}
                </div>
              </>
            )}

            {waitingOnline && (
              <div className="flex items-start gap-3 rounded-2xl border border-border p-5">
                <Loader2 className="h-6 w-6 animate-spin text-primary flex-shrink-0" />
                <div>
                  <p className="font-bold">{tt.waitingPayment}</p>
                  <p className="text-sm text-muted-foreground">{tt.waitingPaymentText}</p>
                </div>
              </div>
            )}

            {order.status === "pending" && order.method === "transfer" && (
              <div className="rounded-2xl border border-border p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Landmark className="h-5 w-5 text-primary" />
                  <p className="font-bold">{tt.transferTitle}</p>
                </div>
                <p className="text-sm text-muted-foreground mb-4">{tt.transferText}</p>
                {bank && (
                  <div className="text-sm">
                    {row(tt.accountHolder, bank.holder)}
                    {row("IBAN", bank.iban)}
                    {bank.bic && row("BIC", bank.bic)}
                    {row(tt.amount, formatPrice(order.amount_cents, locale))}
                    {row(tt.purpose, order.code)}
                    {until && row(tt.transferUntil, until)}
                  </div>
                )}
              </div>
            )}

            {order.status === "pending" && order.method === "cash" && (
              <div className="rounded-2xl border border-border p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Banknote className="h-5 w-5 text-primary" />
                  <p className="font-bold">{tt.cashTitle}</p>
                </div>
                <p className="text-sm text-muted-foreground mb-4">{tt.cashText}</p>
                <div className="text-sm">
                  {row(tt.amount, formatPrice(order.amount_cents, locale))}
                  {row(tt.orderCode, order.code)}
                  {until && row(tt.transferUntil, until)}
                </div>
              </div>
            )}

            {(order.status === "cancelled" || order.status === "expired") && (
              <div className="flex items-start gap-3 rounded-2xl bg-muted p-5">
                {order.status === "cancelled" ? (
                  <XCircle className="h-6 w-6 text-destructive flex-shrink-0" />
                ) : (
                  <Clock className="h-6 w-6 text-muted-foreground flex-shrink-0" />
                )}
                <p>{order.status === "cancelled" ? tt.statusCancelled : tt.statusExpired}</p>
              </div>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  )
}
