"use client"

import React, { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Loader2,
  LogIn,
  Mail,
  Pencil,
  Plus,
  ScanLine,
  Shield,
  Ticket,
  Trash2,
  X,
} from "lucide-react"
import {
  ALL_METHODS,
  effectiveStatus,
  formatPrice,
  isInstantMethod,
  type OrderItem,
  type OrderMethod,
  type OrderStatus,
  type TicketMethod,
  type TicketType,
} from "@/lib/tickets"

interface EventOption {
  id: string
  title: string
  date: string
  tickets_enabled: boolean
  sold: number
}

interface AdminOrder {
  id: string
  code: string
  buyer_name: string
  buyer_email: string
  buyer_phone: string
  method: OrderMethod
  status: OrderStatus
  amount_cents: number
  items: OrderItem[]
  expires_at: string | null
  paid_at: string | null
  confirmed_by: string
  refunded: boolean
  admin_note: string
  created_at: string
  stripe_payment_intent: string | null
  tickets: { total: number; checkedIn: number; nrs: number[] }
}

interface Detail {
  event: {
    id: string
    title: string
    date: string
    tickets_enabled: boolean
    ticket_methods: TicketMethod[]
    tickets_close_at: string | null
  }
  setup: { paypal: boolean; paypalLive: boolean; stripe: boolean; webhook: boolean; bank: boolean }
  activeMethods: TicketMethod[]
  types: (TicketType & { taken: number })[]
  orders: AdminOrder[]
}

const METHOD_LABEL: Record<OrderMethod, string> = {
  paypal: "PayPal",
  online: "Online (Stripe)",
  transfer: "Überweisung",
  cash: "Bar",
  free: "Kostenlos",
}

const STATUS_STYLE: Record<OrderStatus, { label: string; className: string }> = {
  pending: { label: "Wartet auf Zahlung", className: "bg-amber-100 text-amber-900" },
  paid: { label: "Bezahlt", className: "bg-green-100 text-green-900" },
  cancelled: { label: "Storniert", className: "bg-red-100 text-red-900" },
  expired: { label: "Abgelaufen", className: "bg-neutral-200 text-neutral-700" },
}

const emptyType = {
  id: "",
  name: "",
  name_ar: "",
  description: "",
  description_ar: "",
  price: "",
  capacity: "",
  max_per_order: "10",
  sort: "0",
  is_active: true,
}

// "12,50" -> 1250
function toCents(value: string): number | null {
  const clean = value.trim().replace(/\s|€/g, "").replace(",", ".")
  if (clean === "") return 0
  const n = Number(clean)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}

// ISO -> Wert fuer <input type="datetime-local"> in Ortszeit
function toLocalInput(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export default function AdminTicketsPage() {
  const [checking, setChecking] = useState(true)
  const [authenticated, setAuthenticated] = useState(false)
  const [accessError, setAccessError] = useState("")

  const [events, setEvents] = useState<EventOption[]>([])
  const [eventId, setEventId] = useState("")
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  // Einstellungen
  const [enabled, setEnabled] = useState(false)
  const [methods, setMethods] = useState<TicketMethod[]>([])
  const [closeAt, setCloseAt] = useState("")
  const [savingSettings, setSavingSettings] = useState(false)

  // Ticketart bearbeiten
  const [typeForm, setTypeForm] = useState<typeof emptyType | null>(null)
  const [savingType, setSavingType] = useState(false)

  // Bestellungen
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all")
  const [search, setSearch] = useState("")
  const [busyOrder, setBusyOrder] = useState("")

  const flash = (text: string, isError = false) => {
    if (isError) {
      setError(text)
      setMessage("")
    } else {
      setMessage(text)
      setError("")
    }
    window.setTimeout(() => (isError ? setError("") : setMessage("")), 6000)
  }

  useEffect(() => {
    fetch("/api/auth/check")
      .then((res) => setAuthenticated(res.ok))
      .catch(() => setAuthenticated(false))
      .finally(() => setChecking(false))
  }, [])

  const loadEvents = useCallback(async () => {
    const res = await fetch("/api/admin/tickets")
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      setAccessError(res.status === 403 ? "Keine Berechtigung für Tickets." : data.error || "Fehler beim Laden.")
      return
    }
    const list: EventOption[] = data.events || []
    setEvents(list)

    const params = new URLSearchParams(window.location.search)
    const wanted = params.get("event")
    if (params.get("q")) setSearch(params.get("q") || "")
    // Sonst die naechste kommende Veranstaltung, ersatzweise die neueste
    const upcoming = [...list]
      .filter((e) => new Date(e.date).getTime() >= Date.now() - 24 * 3600_000)
      .sort((a, b) => a.date.localeCompare(b.date))[0]
    const pick = list.find((e) => e.id === wanted) || list.find((e) => e.tickets_enabled) || upcoming || list[0]
    if (pick) setEventId(pick.id)
  }, [])

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/tickets/${id}`)
      const data = await res.json()
      if (!res.ok) {
        flash(data.error || "Fehler beim Laden.", true)
        return
      }
      setDetail(data)
      setEnabled(data.event.tickets_enabled)
      setMethods(data.event.ticket_methods || [])
      setCloseAt(toLocalInput(data.event.tickets_close_at))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (authenticated) loadEvents()
  }, [authenticated, loadEvents])
  useEffect(() => {
    if (eventId) loadDetail(eventId)
  }, [eventId, loadDetail])

  const saveSettings = async () => {
    setSavingSettings(true)
    try {
      const res = await fetch(`/api/admin/tickets/${eventId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tickets_enabled: enabled,
          ticket_methods: methods,
          tickets_close_at: closeAt ? new Date(closeAt).toISOString() : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return flash(data.error || "Speichern fehlgeschlagen.", true)
      flash("Einstellungen gespeichert.")
      setEvents((list) => list.map((e) => (e.id === eventId ? { ...e, tickets_enabled: enabled } : e)))
      loadDetail(eventId)
    } finally {
      setSavingSettings(false)
    }
  }

  const saveType = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!typeForm) return
    const price = toCents(typeForm.price)
    if (price === null) return flash("Preis ist keine gültige Zahl.", true)
    const capacity = typeForm.capacity.trim() ? Number(typeForm.capacity) : null
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) {
      return flash("Kontingent muss eine ganze Zahl ab 1 sein — oder leer für unbegrenzt.", true)
    }

    setSavingType(true)
    try {
      const payload = {
        name: typeForm.name,
        name_ar: typeForm.name_ar,
        description: typeForm.description,
        description_ar: typeForm.description_ar,
        price_cents: price,
        capacity,
        max_per_order: Number(typeForm.max_per_order) || 10,
        sort: Number(typeForm.sort) || 0,
        is_active: typeForm.is_active,
      }
      const res = await fetch("/api/admin/tickets/types", {
        method: typeForm.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(typeForm.id ? { id: typeForm.id, ...payload } : { event_id: eventId, ...payload }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return flash(data.error || "Speichern fehlgeschlagen.", true)
      setTypeForm(null)
      flash("Ticketart gespeichert.")
      loadDetail(eventId)
    } finally {
      setSavingType(false)
    }
  }

  const deleteType = async (id: string) => {
    if (!confirm("Diese Ticketart löschen?")) return
    const res = await fetch("/api/admin/tickets/types", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return flash(data.error || "Löschen fehlgeschlagen.", true)
    flash("Ticketart gelöscht.")
    loadDetail(eventId)
  }

  const orderAction = async (order: AdminOrder, action: "confirm" | "cancel" | "resend") => {
    let body: Record<string, unknown> = { action }
    if (action === "confirm") {
      if (!confirm(`Zahlung über ${formatPrice(order.amount_cents)} für ${order.code} (${order.buyer_name}) bestätigen? Die Tickets gehen sofort per Mail raus.`)) return
    }
    if (action === "cancel") {
      const paidOnline = order.status === "paid" && isInstantMethod(order.method) && !order.refunded
      if (paidOnline) {
        const refund = confirm(
          `Bestellung ${order.code} stornieren und ${formatPrice(order.amount_cents)} über ${order.method === "paypal" ? "PayPal" : "Stripe"} erstatten?\n\nOK = stornieren und erstatten\nAbbrechen = nichts tun`,
        )
        if (!refund) return
        body = { action, refund: true }
      } else if (!confirm(`Bestellung ${order.code} stornieren? Die Tickets werden ungültig.`)) {
        return
      }
    }

    setBusyOrder(order.id)
    try {
      const res = await fetch(`/api/admin/tickets/orders/${order.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return flash(data.error || "Aktion fehlgeschlagen.", true)
      flash(
        action === "confirm"
          ? "Zahlung bestätigt, Tickets verschickt."
          : action === "resend"
            ? "Mail erneut gesendet."
            : data.refunded
              ? "Storniert und erstattet."
              : "Storniert.",
      )
      loadDetail(eventId)
    } finally {
      setBusyOrder("")
    }
  }

  const orders = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return (detail?.orders || [])
      .map((o) => ({ ...o, status: effectiveStatus(o) }))
      .filter((o) => statusFilter === "all" || o.status === statusFilter)
      .filter(
        (o) =>
          !needle ||
          [o.code, o.buyer_name, o.buyer_email, o.buyer_phone, ...o.tickets.nrs.map((n) => `#${n}`)]
            .join(" ")
            .toLowerCase()
            .includes(needle),
      )
  }, [detail, statusFilter, search])

  const stats = useMemo(() => {
    const all = (detail?.orders || []).map((o) => ({ ...o, status: effectiveStatus(o) }))
    const paid = all.filter((o) => o.status === "paid")
    const pending = all.filter((o) => o.status === "pending")
    return {
      tickets: paid.reduce((s, o) => s + o.tickets.total, 0),
      checkedIn: paid.reduce((s, o) => s + o.tickets.checkedIn, 0),
      revenue: paid.filter((o) => !o.refunded).reduce((s, o) => s + o.amount_cents, 0),
      pendingCount: pending.length,
      pendingAmount: pending.reduce((s, o) => s + o.amount_cents, 0),
    }
  }, [detail])

  if (checking) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center pt-20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    )
  }

  if (!authenticated || accessError) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center">
            {authenticated ? (
              <Shield className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            ) : (
              <LogIn className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            )}
            <h1 className="text-2xl font-bold mb-2">{authenticated ? "Kein Zugriff" : "Anmeldung erforderlich"}</h1>
            <p className="text-muted-foreground mb-6">
              {authenticated ? accessError : "Bitte melden Sie sich im Admin-Bereich an."}
            </p>
            {!authenticated && (
              <Button asChild>
                <a href="/admin">Zum Admin-Login</a>
              </Button>
            )}
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  const setup = detail?.setup
  const warnings: string[] = []
  if (setup && methods.includes("paypal") && !setup.paypal)
    warnings.push("PayPal ist gewählt, aber PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET fehlen — die Option wird nicht angezeigt.")
  if (setup && methods.includes("paypal") && setup.paypal && !setup.paypalLive)
    warnings.push("PayPal läuft im Testmodus (Sandbox): Es fließt kein echtes Geld. Für den Betrieb PAYPAL_ENV=live und die Live-Zugangsdaten setzen.")
  if (setup && methods.includes("online") && !setup.stripe)
    warnings.push("Online-Zahlung ist gewählt, aber STRIPE_SECRET_KEY fehlt in Vercel — die Option wird nicht angezeigt.")
  if (setup && methods.includes("online") && setup.stripe && !setup.webhook)
    warnings.push("STRIPE_WEBHOOK_SECRET fehlt — Tickets kommen dann nur, wenn Käufer nach der Zahlung zur Seite zurückkehren.")
  if (setup && methods.includes("transfer") && !setup.bank)
    warnings.push("Überweisung ist gewählt, aber BANK_IBAN fehlt in Vercel — die Option wird nicht angezeigt.")
  if (detail && enabled && detail.types.filter((t) => t.is_active).length === 0)
    warnings.push("Es gibt noch keine aktive Ticketart — auf der Veranstaltungsseite erscheint nichts.")

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 pt-20">
        <section className="px-4 sm:px-6 pt-10 pb-6 bg-gradient-to-b from-secondary to-background">
          <div className="max-w-5xl mx-auto">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
              <div>
                <p className="text-sm font-medium tracking-wide uppercase text-primary mb-2">Tickets · التذاكر</p>
                <h1 className="text-3xl md:text-4xl font-bold text-foreground">Ticketverkauf</h1>
                <p className="text-muted-foreground mt-1">Ticketarten, Zahlarten und Bestellungen je Veranstaltung.</p>
              </div>
              <Button asChild variant="outline" className="gap-2">
                <Link href="/admin/einlass">
                  <ScanLine className="h-4 w-4" />
                  Zum Einlass
                </Link>
              </Button>
            </div>

            <select
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
              aria-label="Veranstaltung"
            >
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {new Date(e.date).toLocaleDateString("de-DE")} · {e.title}
                  {e.tickets_enabled ? ` · Verkauf aktiv (${e.sold})` : e.sold ? ` (${e.sold})` : ""}
                </option>
              ))}
            </select>

            {detail && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
                {[
                  { label: "Tickets verkauft", value: String(stats.tickets) },
                  { label: "Eingelassen", value: String(stats.checkedIn) },
                  { label: "Einnahmen", value: formatPrice(stats.revenue).replace("kostenlos", "0 €") },
                  {
                    label: "Offene Zahlungen",
                    value: `${stats.pendingCount}${stats.pendingAmount ? ` · ${formatPrice(stats.pendingAmount)}` : ""}`,
                  },
                ].map((s) => (
                  <div key={s.label} className="rounded-xl border border-border bg-background p-4">
                    <p className="text-2xl font-bold tabular-nums">{s.value}</p>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground mt-1">{s.label}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="px-4 sm:px-6 pb-16">
          <div className="max-w-5xl mx-auto space-y-8">
            {(message || error) && (
              <p
                className={`rounded-lg px-4 py-3 text-sm ${
                  error ? "bg-destructive/10 text-destructive" : "bg-green-100 text-green-900"
                }`}
              >
                {error || message}
              </p>
            )}

            {loading && !detail && <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />}

            {detail && (
              <>
                {/* Einstellungen */}
                <div className="rounded-2xl border border-border p-5 space-y-4">
                  <h2 className="text-xl font-bold">Einstellungen</h2>
                  <label className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                      className="h-5 w-5"
                    />
                    <span className="font-medium">Ticketverkauf auf der Veranstaltungsseite anzeigen</span>
                  </label>

                  <div>
                    <p className="text-sm font-medium mb-2">Zahlarten</p>
                    <div className="flex flex-wrap gap-4">
                      {ALL_METHODS.map((m) => (
                        <label key={m} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={methods.includes(m)}
                            onChange={(e) =>
                              setMethods((list) => (e.target.checked ? [...list, m] : list.filter((x) => x !== m)))
                            }
                            className="h-4 w-4"
                          />
                          {METHOD_LABEL[m]}
                        </label>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground mt-2">
                      PayPal läuft direkt über das PayPal-Konto des Vereins, das Ticket kommt sofort nach der Zahlung.
                      Online (Stripe) umfasst Karte, Apple Pay, Google Pay, SEPA-Lastschrift und Klarna. Überweisung
                      und Bar bestätigen Sie unten von Hand.
                    </p>
                  </div>

                  <div className="max-w-xs">
                    <Label htmlFor="close-at">Verkaufsende (leer = Beginn der Veranstaltung)</Label>
                    <Input id="close-at" type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} />
                  </div>

                  {warnings.map((w) => (
                    <p key={w} className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 rounded-lg p-3">
                      <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                      {w}
                    </p>
                  ))}

                  <Button onClick={saveSettings} disabled={savingSettings} className="gap-2">
                    {savingSettings && <Loader2 className="h-4 w-4 animate-spin" />}
                    Einstellungen speichern
                  </Button>
                </div>

                {/* Ticketarten */}
                <div className="rounded-2xl border border-border p-5">
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <h2 className="text-xl font-bold">Ticketarten</h2>
                    {!typeForm && (
                      <Button size="sm" className="gap-2" onClick={() => setTypeForm({ ...emptyType, sort: String(detail.types.length) })}>
                        <Plus className="h-4 w-4" />
                        Ticketart
                      </Button>
                    )}
                  </div>

                  {detail.types.length === 0 && !typeForm && (
                    <p className="text-muted-foreground text-sm">
                      Noch keine Ticketart. Beispiele: Erwachsene 10 €, Kinder 5 €, Mitglieder 0 €.
                    </p>
                  )}

                  <ul className="divide-y divide-border">
                    {detail.types.map((type) => (
                      <li key={type.id} className="flex flex-wrap items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <p className={`font-semibold ${type.is_active ? "" : "text-muted-foreground line-through"}`}>
                            {type.name}
                            {type.name_ar && (
                              <span className="font-normal text-muted-foreground ms-2" dir="rtl">
                                {type.name_ar}
                              </span>
                            )}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {formatPrice(type.price_cents)} · {type.taken} vergeben
                            {type.capacity ? ` von ${type.capacity}` : " · unbegrenzt"} · max. {type.max_per_order} pro
                            Bestellung
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label="Bearbeiten"
                            onClick={() =>
                              setTypeForm({
                                id: type.id,
                                name: type.name,
                                name_ar: type.name_ar,
                                description: type.description,
                                description_ar: type.description_ar,
                                price: (type.price_cents / 100).toFixed(2).replace(".", ","),
                                capacity: type.capacity ? String(type.capacity) : "",
                                max_per_order: String(type.max_per_order),
                                sort: String(type.sort),
                                is_active: type.is_active,
                              })
                            }
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label="Löschen"
                            className="text-destructive hover:text-destructive"
                            onClick={() => deleteType(type.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {typeForm && (
                    <form onSubmit={saveType} className="mt-4 rounded-xl bg-muted p-4 grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="tt-name">Name (Deutsch)</Label>
                        <Input id="tt-name" value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} required maxLength={100} placeholder="Erwachsene" />
                      </div>
                      <div>
                        <Label htmlFor="tt-name-ar">Name (Arabisch)</Label>
                        <Input id="tt-name-ar" dir="rtl" value={typeForm.name_ar} onChange={(e) => setTypeForm({ ...typeForm, name_ar: e.target.value })} maxLength={100} placeholder="بالغون" />
                      </div>
                      <div>
                        <Label htmlFor="tt-desc">Hinweis (Deutsch, optional)</Label>
                        <Input id="tt-desc" value={typeForm.description} onChange={(e) => setTypeForm({ ...typeForm, description: e.target.value })} maxLength={300} placeholder="ab 14 Jahren" />
                      </div>
                      <div>
                        <Label htmlFor="tt-desc-ar">Hinweis (Arabisch, optional)</Label>
                        <Input id="tt-desc-ar" dir="rtl" value={typeForm.description_ar} onChange={(e) => setTypeForm({ ...typeForm, description_ar: e.target.value })} maxLength={300} />
                      </div>
                      <div>
                        <Label htmlFor="tt-price">Preis in € (0 = kostenlos)</Label>
                        <Input id="tt-price" inputMode="decimal" value={typeForm.price} onChange={(e) => setTypeForm({ ...typeForm, price: e.target.value })} placeholder="10,00" />
                      </div>
                      <div>
                        <Label htmlFor="tt-cap">Kontingent (leer = unbegrenzt)</Label>
                        <Input id="tt-cap" inputMode="numeric" value={typeForm.capacity} onChange={(e) => setTypeForm({ ...typeForm, capacity: e.target.value })} placeholder="200" />
                      </div>
                      <div>
                        <Label htmlFor="tt-max">Höchstens pro Bestellung</Label>
                        <Input id="tt-max" inputMode="numeric" value={typeForm.max_per_order} onChange={(e) => setTypeForm({ ...typeForm, max_per_order: e.target.value })} />
                      </div>
                      <div>
                        <Label htmlFor="tt-sort">Reihenfolge</Label>
                        <Input id="tt-sort" inputMode="numeric" value={typeForm.sort} onChange={(e) => setTypeForm({ ...typeForm, sort: e.target.value })} />
                      </div>
                      <label className="flex items-center gap-2 text-sm sm:col-span-2">
                        <input type="checkbox" checked={typeForm.is_active} onChange={(e) => setTypeForm({ ...typeForm, is_active: e.target.checked })} className="h-4 w-4" />
                        Aktiv (im Verkauf)
                      </label>
                      {typeForm.id && (
                        <p className="text-xs text-muted-foreground sm:col-span-2">
                          Änderungen an Name und Preis gelten nur für neue Bestellungen.
                        </p>
                      )}
                      <div className="flex gap-2 sm:col-span-2">
                        <Button type="submit" disabled={savingType} className="gap-2">
                          {savingType && <Loader2 className="h-4 w-4 animate-spin" />}
                          Speichern
                        </Button>
                        <Button type="button" variant="outline" onClick={() => setTypeForm(null)} className="gap-2">
                          <X className="h-4 w-4" />
                          Abbrechen
                        </Button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Bestellungen */}
                <div className="rounded-2xl border border-border p-5">
                  <h2 className="text-xl font-bold mb-4">Bestellungen</h2>
                  <div className="flex flex-wrap gap-2 mb-4">
                    {(["all", "pending", "paid", "cancelled", "expired"] as const).map((s) => (
                      <Button
                        key={s}
                        size="sm"
                        variant={statusFilter === s ? "default" : "outline"}
                        onClick={() => setStatusFilter(s)}
                      >
                        {s === "all" ? "Alle" : STATUS_STYLE[s].label}
                      </Button>
                    ))}
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Code, Name, E-Mail, #Nr"
                      className="h-9 max-w-xs ms-auto"
                    />
                  </div>

                  {orders.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Keine Bestellungen.</p>
                  ) : (
                    <ul className="space-y-3">
                      {orders.map((order) => {
                        const style = STATUS_STYLE[order.status]
                        const busy = busyOrder === order.id
                        return (
                          <li key={order.id} className="rounded-xl border border-border p-4">
                            <div className="flex flex-wrap items-start gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold">
                                  <span className="font-mono">{order.code}</span> · {order.buyer_name}
                                </p>
                                <p className="text-sm text-muted-foreground break-all">
                                  {order.buyer_email}
                                  {order.buyer_phone && ` · ${order.buyer_phone}`}
                                </p>
                                <p className="text-sm mt-1">
                                  {order.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} ·{" "}
                                  <strong>{formatPrice(order.amount_cents)}</strong> · {METHOD_LABEL[order.method]}
                                </p>
                                <p className="text-xs text-muted-foreground mt-1">
                                  Bestellt {formatDateTime(order.created_at)}
                                  {order.paid_at && ` · bezahlt ${formatDateTime(order.paid_at)}`}
                                  {order.confirmed_by && ` · bestätigt von ${order.confirmed_by}`}
                                  {order.status === "pending" && order.expires_at && ` · reserviert bis ${formatDateTime(order.expires_at)}`}
                                  {order.refunded && " · erstattet"}
                                </p>
                                {order.tickets.total > 0 && (
                                  <p className="text-xs text-muted-foreground mt-1">
                                    Tickets {[...order.tickets.nrs].sort((a, b) => a - b).map((n) => `#${n}`).join(", ")} ·{" "}
                                    {order.tickets.checkedIn}/{order.tickets.total} eingelassen
                                  </p>
                                )}
                              </div>
                              <span className={`text-xs font-semibold rounded-full px-3 py-1 ${style.className}`}>
                                {style.label}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-2 mt-3">
                              {(order.status === "pending" || order.status === "expired") && !isInstantMethod(order.method) && (
                                <Button size="sm" className="gap-2" disabled={busy} onClick={() => orderAction(order, "confirm")}>
                                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                                  Zahlung eingegangen
                                </Button>
                              )}
                              {(order.status === "paid" || order.status === "pending") && (
                                <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={() => orderAction(order, "resend")}>
                                  <Mail className="h-4 w-4" />
                                  Mail erneut senden
                                </Button>
                              )}
                              {order.status !== "cancelled" && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-2 text-destructive hover:text-destructive"
                                  disabled={busy}
                                  onClick={() => orderAction(order, "cancel")}
                                >
                                  <Ban className="h-4 w-4" />
                                  Stornieren
                                </Button>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}

            {events.length === 0 && !loading && (
              <div className="text-center py-12 bg-muted rounded-2xl">
                <Ticket className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <p className="text-muted-foreground">Noch keine Veranstaltungen angelegt.</p>
              </div>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  )
}
