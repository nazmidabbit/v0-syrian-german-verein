"use client"

import React, { useEffect, useState } from "react"
import { Label } from "@/components/ui/label"
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Loader2 } from "lucide-react"
import {
  MOVEMENT_TYPE_LABELS,
  formatEventDate,
  formatQuantity,
  type InventoryEvent,
  type InventoryItem,
  type InventoryMovement,
  type MovementType,
} from "@/lib/inventory"
import { lagerApi, selectClass } from "./api"

interface Props {
  items: InventoryItem[]
  events: InventoryEvent[]
}

const LIMIT = 200

const typeStyle: Record<MovementType, { icon: React.ElementType; className: string; sign: string }> = {
  in: { icon: ArrowDownToLine, className: "bg-green-100 text-green-800", sign: "+" },
  out: { icon: ArrowUpFromLine, className: "bg-red-100 text-red-800", sign: "−" },
  transfer: { icon: ArrowLeftRight, className: "bg-blue-100 text-blue-800", sign: "" },
}

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  })

export function ProtokollTab({ items, events }: Props) {
  const [itemId, setItemId] = useState("")
  const [eventId, setEventId] = useState("")
  const [movements, setMovements] = useState<InventoryMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = new URLSearchParams({ limit: String(LIMIT) })
    if (itemId) params.set("itemId", itemId)
    if (eventId) params.set("eventId", eventId)

    lagerApi<{ movements: InventoryMovement[] }>(`/movements?${params}`).then((result) => {
      if (cancelled) return
      setMovements(result.data?.movements || [])
      setError(result.ok ? "" : result.error)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [itemId, eventId])

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <div className="flex-1 min-w-[180px]">
          <Label htmlFor="log-item">Artikel</Label>
          <select id="log-item" value={itemId} onChange={(e) => setItemId(e.target.value)} className={selectClass}>
            <option value="">Alle Artikel</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>
        <div className="flex-1 min-w-[180px]">
          <Label htmlFor="log-event">Veranstaltung</Label>
          <select id="log-event" value={eventId} onChange={(e) => setEventId(e.target.value)} className={selectClass}>
            <option value="">Alle Buchungen</option>
            {events.map((event) => (
              <option key={event.id} value={event.id}>
                {formatEventDate(event.date)} – {event.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <p className="text-destructive text-sm bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 mb-6">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : movements.length === 0 ? (
        <p className="text-center text-muted-foreground py-16">Keine Buchungen gefunden.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Datum</th>
                  <th className="px-3 py-2 font-medium">Art</th>
                  <th className="px-3 py-2 font-medium">Artikel</th>
                  <th className="px-3 py-2 font-medium text-right">Menge</th>
                  <th className="px-3 py-2 font-medium">Lagerort</th>
                  <th className="px-3 py-2 font-medium">Gebucht von</th>
                  <th className="px-3 py-2 font-medium">Veranstaltung / Notiz</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((movement) => {
                  const style = typeStyle[movement.type]
                  return (
                    <tr key={movement.id} className="border-t border-border align-top">
                      <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(movement.created_at)}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${style.className}`}>
                          <style.icon className="h-3 w-3" /> {MOVEMENT_TYPE_LABELS[movement.type]}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">{movement.item?.name || "–"}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {style.sign}{formatQuantity(movement.quantity)} {movement.item?.unit}
                      </td>
                      <td className="px-3 py-2">
                        {movement.type === "transfer"
                          ? `${movement.from_location?.name || "?"} → ${movement.to_location?.name || "?"}`
                          : movement.from_location?.name || movement.to_location?.name || "–"}
                      </td>
                      <td className="px-3 py-2">{movement.user_name}</td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {movement.event && (
                          <span className="block text-foreground">
                            {formatEventDate(movement.event.date)} – {movement.event.title}
                          </span>
                        )}
                        {movement.note}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {movements.length >= LIMIT && (
            <p className="text-xs text-muted-foreground mt-3">
              Es werden die neuesten {LIMIT} Buchungen gezeigt. Für ältere bitte nach Artikel oder Veranstaltung filtern.
            </p>
          )}
        </>
      )}
    </div>
  )
}
