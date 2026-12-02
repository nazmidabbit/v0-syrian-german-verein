"use client"

import React, { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useLanguage } from "@/components/language-provider"
import { formatPrice, type TicketMethod } from "@/lib/tickets"
import { Banknote, CreditCard, Landmark, Loader2, Minus, Plus, Ticket, Wallet } from "lucide-react"

interface ShopType {
  id: string
  name: string
  name_ar: string
  description: string
  description_ar: string
  price_cents: number
  max_per_order: number
  left: number | null
}

interface ShopData {
  enabled: boolean
  closed?: boolean
  methods?: TicketMethod[]
  types?: ShopType[]
}

const METHOD_ICON: Record<TicketMethod, React.ElementType> = {
  paypal: Wallet,
  online: CreditCard,
  transfer: Landmark,
  cash: Banknote,
}

// Ticketkauf auf der Veranstaltungsseite. Erscheint nur, wenn der Verkauf
// fuer die Veranstaltung eingeschaltet ist.
export function TicketShop({ eventId }: { eventId: string }) {
  const { t, locale } = useLanguage()
  const tt = t.tickets

  const [data, setData] = useState<ShopData | null>(null)
  const [qty, setQty] = useState<Record<string, number>>({})
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [company, setCompany] = useState("")
  const [method, setMethod] = useState<TicketMethod | "">("")
  const [consent, setConsent] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  useEffect(() => {
    let alive = true
    fetch(`/api/tickets/event/${eventId}`)
      .then((res) => (res.ok ? res.json() : { enabled: false }))
      .then((json: ShopData) => {
        if (!alive) return
        setData(json)
        if (json.methods?.length) setMethod(json.methods[0])
      })
      .catch(() => alive && setData({ enabled: false }))

    // Rueckkehr von einer abgebrochenen Zahlung (PayPal oder Stripe)
    if (new URLSearchParams(window.location.search).get("tickets") === "abgebrochen") {
      setNotice(tt.cancelled)
    }
    return () => {
      alive = false
    }
  }, [eventId, tt.cancelled])

  const types = data?.types || []
  const total = useMemo(
    () => types.reduce((sum, type) => sum + type.price_cents * (qty[type.id] || 0), 0),
    [types, qty],
  )
  const count = Object.values(qty).reduce((a, b) => a + b, 0)
  const isFree = count > 0 && total === 0

  if (!data?.enabled || types.length === 0) return null

  const label = (type: ShopType) => (locale === "ar" && type.name_ar ? type.name_ar : type.name)
  const description = (type: ShopType) =>
    locale === "ar" && type.description_ar ? type.description_ar : type.description

  const change = (type: ShopType, delta: number) => {
    setQty((current) => {
      const max = Math.min(type.max_per_order, type.left ?? Infinity)
      const next = Math.max(0, Math.min(max, (current[type.id] || 0) + delta))
      return { ...current, [type.id]: next }
    })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (count === 0) {
      setError(tt.chooseTickets)
      return
    }
    setSending(true)
    try {
      const res = await fetch("/api/tickets/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId,
          items: Object.entries(qty)
            .filter(([, n]) => n > 0)
            .map(([typeId, n]) => ({ typeId, qty: n })),
          name,
          email,
          phone,
          // Bei Gratis-Tickets spielt die Zahlart keine Rolle
          method: method || "cash",
          locale,
          privacyConsent: consent,
          company,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.redirect) {
        window.location.href = json.redirect
        return
      }
      const key = json.error as keyof typeof tt.errors
      setError(tt.errors[key] || tt.errors.generic)
      // Restplaetze koennten sich geaendert haben
      fetch(`/api/tickets/event/${eventId}`)
        .then((r) => r.json())
        .then(setData)
        .catch(() => undefined)
    } catch {
      setError(tt.errors.generic)
    } finally {
      setSending(false)
    }
  }

  const methods = data.methods || []
  const canBuy = !data.closed && (methods.length > 0 || isFree)

  return (
    <section id="tickets" className="mt-8 rounded-2xl border border-primary/20 bg-primary/5 p-6 md:p-8">
      <div className="flex items-center gap-3 mb-2">
        <Ticket className="h-6 w-6 text-primary" />
        <h2 className="text-2xl font-bold text-foreground">{tt.title}</h2>
      </div>
      <p className="text-muted-foreground mb-6">{tt.subtitle}</p>

      {notice && (
        <p className="mb-4 rounded-lg bg-amber-100 text-amber-900 px-4 py-3 text-sm dark:bg-amber-900/30 dark:text-amber-100">
          {notice}
        </p>
      )}

      {data.closed ? (
        <p className="text-muted-foreground">{tt.salesClosed}</p>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <ul className="divide-y divide-border rounded-xl border border-border bg-background">
            {types.map((type) => {
              const soldOut = type.left === 0
              const n = qty[type.id] || 0
              return (
                <li key={type.id} className="flex items-center gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-foreground">{label(type)}</p>
                    {description(type) && <p className="text-sm text-muted-foreground">{description(type)}</p>}
                    <p className="text-sm mt-1">
                      <span className="font-medium text-primary">{formatPrice(type.price_cents, locale)}</span>
                      {type.left !== null && !soldOut && type.left <= 20 && (
                        <span className="text-muted-foreground"> · {tt.left.replace("{n}", String(type.left))}</span>
                      )}
                    </p>
                  </div>
                  {soldOut ? (
                    <span className="text-sm font-medium text-destructive">{tt.soldOut}</span>
                  ) : (
                    <div className="flex items-center gap-2" aria-label={`${tt.quantity}: ${label(type)}`}>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => change(type, -1)}
                        disabled={n === 0}
                        aria-label="−"
                      >
                        <Minus className="h-4 w-4" />
                      </Button>
                      <span className="w-6 text-center font-semibold tabular-nums">{n}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => change(type, 1)}
                        disabled={n >= Math.min(type.max_per_order, type.left ?? Infinity)}
                        aria-label="+"
                      >
                        <Plus className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="flex items-center justify-between text-lg font-bold">
            <span>{tt.total}</span>
            <span className="tabular-nums" dir="ltr">
              {formatPrice(total, locale)}
            </span>
          </div>

          {count > 0 && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor="ticket-name">{tt.name}</Label>
                  <Input
                    id="ticket-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="name"
                  />
                </div>
                <div>
                  <Label htmlFor="ticket-email">{tt.email}</Label>
                  <Input
                    id="ticket-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    maxLength={200}
                    autoComplete="email"
                    dir="ltr"
                  />
                </div>
                <div>
                  <Label htmlFor="ticket-phone">{tt.phone}</Label>
                  <Input
                    id="ticket-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    maxLength={40}
                    autoComplete="tel"
                    dir="ltr"
                  />
                </div>
                {/* Honeypot: fuer Menschen unsichtbar */}
                <input
                  type="text"
                  name="company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  className="hidden"
                  aria-hidden="true"
                />
              </div>

              {!isFree &&
                (methods.length === 0 ? (
                  <p className="text-muted-foreground">{tt.noMethods}</p>
                ) : (
                  <fieldset>
                    <legend className="text-sm font-medium mb-2">{tt.method}</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {methods.map((m) => {
                        const Icon = METHOD_ICON[m]
                        const [title, hint] = {
                          paypal: [tt.methodPaypal, tt.methodPaypalHint],
                          online: [tt.methodOnline, tt.methodOnlineHint],
                          transfer: [tt.methodTransfer, tt.methodTransferHint],
                          cash: [tt.methodCash, tt.methodCashHint],
                        }[m]
                        return (
                          <label
                            key={m}
                            className={`cursor-pointer rounded-xl border-2 p-4 transition-colors ${
                              method === m ? "border-primary bg-background" : "border-border bg-background/60"
                            }`}
                          >
                            <input
                              type="radio"
                              name="method"
                              value={m}
                              checked={method === m}
                              onChange={() => setMethod(m)}
                              className="sr-only"
                            />
                            <Icon className="h-5 w-5 text-primary mb-2" />
                            <p className="font-semibold text-sm">{title}</p>
                            <p className="text-xs text-muted-foreground mt-1">{hint}</p>
                          </label>
                        )
                      })}
                    </div>
                  </fieldset>
                ))}

              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  required
                  className="mt-1 h-4 w-4 accent-[var(--primary)]"
                />
                <span>
                  {tt.privacy}{" "}
                  <Link href="/datenschutz" target="_blank" className="underline text-primary">
                    ↗
                  </Link>
                </span>
              </label>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <Button type="submit" size="lg" className="w-full gap-2" disabled={sending || !canBuy || !consent}>
                {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Ticket className="h-5 w-5" />}
                {sending ? tt.processing : isFree ? tt.buyFree : `${tt.buy} · ${formatPrice(total, locale)}`}
              </Button>
            </>
          )}

          {count === 0 && error && <p className="text-sm text-destructive">{error}</p>}
        </form>
      )}
    </section>
  )
}
