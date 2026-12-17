"use client"

import React, { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CheckCircle2, Copy, Loader2, Plus, Printer, Trash2, TriangleAlert } from "lucide-react"
import {
  categoryLabel,
  formatEventDate,
  formatQuantity,
  type EventNeed,
  type InventoryEvent,
  type InventoryItem,
} from "@/lib/inventory"
import { lagerApi, parseQuantity, selectClass } from "./api"

interface Props {
  items: InventoryItem[]
  events: InventoryEvent[]
}

// Naechste anstehende Veranstaltung vorauswaehlen, sonst die juengste
function defaultEventId(events: InventoryEvent[]): string {
  const now = Date.now()
  const upcoming = events
    .filter((event) => new Date(event.date).getTime() >= now - 24 * 3600_000)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  return upcoming[0]?.id || events[0]?.id || ""
}

export function BedarfTab({ items, events }: Props) {
  const [eventId, setEventId] = useState(() => defaultEventId(events))
  const [needs, setNeeds] = useState<EventNeed[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [onlyMissing, setOnlyMissing] = useState(false)

  const [newItemId, setNewItemId] = useState("")
  const [newQuantity, setNewQuantity] = useState("")
  const [copyFrom, setCopyFrom] = useState("")
  // Geaenderte, noch nicht gespeicherte Mengen je Bedarfszeile
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const event = events.find((entry) => entry.id === eventId)
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])

  const load = useCallback(async () => {
    if (!eventId) return
    const result = await lagerApi<{ needs: EventNeed[] }>(`/needs?eventId=${eventId}`)
    setNeeds(result.data?.needs || [])
    setError(result.ok ? "" : result.error)
    setDrafts({})
  }, [eventId])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  const run = async (key: string, action: () => ReturnType<typeof lagerApi>, onSuccess?: () => void) => {
    setError("")
    setBusy(key)
    const result = await action()
    if (result.ok) {
      await load()
      onSuccess?.()
    } else {
      setError(result.error)
    }
    setBusy(null)
  }

  const rows = useMemo(
    () =>
      needs
        .map((need) => {
          const item = itemById.get(need.item_id)
          const inStock = item?.total || 0
          // Was schon entnommen wurde, liegt nicht mehr im Lager, ist aber gedeckt
          const missing = Math.max(0, need.quantity - need.taken - inStock)
          return { need, item, inStock, missing }
        })
        .filter((row) => row.item)
        .sort((a, b) =>
          a.item!.category === b.item!.category
            ? a.item!.name.localeCompare(b.item!.name, "de")
            : categoryLabel(a.item!.category).localeCompare(categoryLabel(b.item!.category), "de"),
        ),
    [needs, itemById],
  )

  const missingCount = rows.filter((row) => row.missing > 0).length
  const shown = onlyMissing ? rows.filter((row) => row.missing > 0) : rows
  const usedIds = new Set(needs.map((need) => need.item_id))
  const addable = items.filter((item) => item.is_active && !usedIds.has(item.id))

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const quantity = parseQuantity(newQuantity)
    if (!newItemId || !Number.isFinite(quantity) || quantity <= 0) {
      setError("Bitte Artikel und eine Menge größer 0 angeben.")
      return
    }
    run("add", () => lagerApi("/needs", "POST", { eventId, itemId: newItemId, quantity }), () => {
      setNewItemId("")
      setNewQuantity("")
    })
  }

  const saveQuantity = (need: EventNeed) => {
    const quantity = parseQuantity(drafts[need.id] ?? "")
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError("Bitte eine Menge größer 0 angeben.")
      return
    }
    run(need.id, () =>
      lagerApi("/needs", "POST", { eventId, itemId: need.item_id, quantity, note: need.note }),
    )
  }

  if (events.length === 0) {
    return (
      <p className="text-center text-muted-foreground py-16">
        Noch keine Veranstaltungen angelegt. Bedarfslisten gehören immer zu einer Veranstaltung.
      </p>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-6 print:hidden">
        <div className="flex-1 min-w-[220px]">
          <Label htmlFor="need-event">Veranstaltung</Label>
          <select id="need-event" value={eventId} onChange={(e) => setEventId(e.target.value)} className={selectClass}>
            {events.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {formatEventDate(entry.date)} – {entry.title}
              </option>
            ))}
          </select>
        </div>
        <Button size="sm" variant="outline" onClick={() => window.print()} disabled={rows.length === 0} className="gap-1 h-9">
          <Printer className="h-4 w-4" /> Liste drucken
        </Button>
      </div>

      {/* Ueberschrift nur fuer den Ausdruck */}
      {event && (
        <div className="hidden print:block mb-4">
          <h2 className="text-xl font-bold">Bedarfsliste: {event.title}</h2>
          <p className="text-sm">Veranstaltung am {formatEventDate(event.date)}</p>
        </div>
      )}

      {error && (
        <p className="text-destructive text-sm bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 mb-6 print:hidden">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <>
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mb-4 text-sm print:hidden">
              {missingCount === 0 ? (
                <span className="inline-flex items-center gap-1 font-semibold text-green-700">
                  <CheckCircle2 className="h-4 w-4" /> Alles vorhanden ({rows.length} Artikel)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-semibold text-orange-700">
                  <TriangleAlert className="h-4 w-4" /> {missingCount} von {rows.length} Artikeln fehlen noch
                </span>
              )}
              <label className="flex items-center gap-2 text-muted-foreground">
                <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
                Nur Fehlendes zeigen (Einkaufsliste)
              </label>
            </div>
          )}

          {rows.length === 0 ? (
            <p className="text-center text-muted-foreground py-10 print:hidden">
              Für diese Veranstaltung ist noch kein Bedarf eingetragen.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border mb-8">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Artikel</th>
                    <th className="px-3 py-2 font-medium">Kategorie</th>
                    <th className="px-3 py-2 font-medium text-right">Benötigt</th>
                    <th className="px-3 py-2 font-medium text-right">Im Lager</th>
                    <th className="px-3 py-2 font-medium text-right">Entnommen</th>
                    <th className="px-3 py-2 font-medium text-right">Fehlt</th>
                    <th className="px-3 py-2 print:hidden" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ need, item, inStock, missing }) => {
                    const draft = drafts[need.id]
                    const changed = draft !== undefined && parseQuantity(draft) !== need.quantity
                    return (
                      <tr key={need.id} className="border-t border-border">
                        <td className="px-3 py-2 font-medium text-foreground">
                          {item!.name}
                          <span className="text-xs font-normal text-muted-foreground ms-1">({item!.unit})</span>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{categoryLabel(item!.category)}</td>
                        <td className="px-3 py-2 text-right">
                          <span className="hidden print:inline">{formatQuantity(need.quantity)}</span>
                          <span className="inline-flex items-center gap-1 print:hidden">
                            <Input
                              aria-label={`Benötigte Menge ${item!.name}`}
                              inputMode="decimal"
                              className="h-8 w-20 text-right"
                              value={draft ?? String(need.quantity).replace(".", ",")}
                              onChange={(e) => setDrafts((prev) => ({ ...prev, [need.id]: e.target.value }))}
                              onKeyDown={(e) => { if (e.key === "Enter" && changed) saveQuantity(need) }}
                            />
                            {changed && (
                              <Button size="sm" className="h-8" disabled={busy === need.id} onClick={() => saveQuantity(need)}>
                                OK
                              </Button>
                            )}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">{formatQuantity(inStock)}</td>
                        <td className="px-3 py-2 text-right">{need.taken > 0 ? formatQuantity(need.taken) : "–"}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${missing > 0 ? "text-orange-700" : "text-green-700"}`}>
                          {missing > 0 ? formatQuantity(missing) : "✓"}
                        </td>
                        <td className="px-3 py-2 text-right print:hidden">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === need.id}
                            onClick={() => run(need.id, () => lagerApi(`/needs/${need.id}`, "DELETE"))}
                            aria-label={`${item!.name} aus der Bedarfsliste entfernen`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 print:hidden">
            <form onSubmit={add} className="bg-muted rounded-xl p-5 flex flex-col gap-3">
              <h2 className="font-bold text-foreground">Artikel zum Bedarf hinzufügen</h2>
              {addable.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Alle Artikel stehen bereits auf der Liste. Neue Artikel legen Sie unter „Bestand“ an.
                </p>
              ) : (
                <>
                  <div>
                    <Label htmlFor="need-item">Artikel</Label>
                    <select
                      id="need-item"
                      value={newItemId}
                      onChange={(e) => setNewItemId(e.target.value)}
                      className={selectClass}
                      required
                    >
                      <option value="">Bitte wählen …</option>
                      {addable.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} (im Lager: {formatQuantity(item.total)} {item.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="need-quantity">Benötigte Menge</Label>
                    <Input
                      id="need-quantity"
                      inputMode="decimal"
                      value={newQuantity}
                      onChange={(e) => setNewQuantity(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={busy === "add"} className="gap-1 self-start">
                    {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    Hinzufügen
                  </Button>
                </>
              )}
            </form>

            {events.length > 1 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (copyFrom) {
                    run("copy", () => lagerApi("/needs", "POST", { eventId, copyFromEventId: copyFrom }), () => setCopyFrom(""))
                  }
                }}
                className="bg-muted rounded-xl p-5 flex flex-col gap-3"
              >
                <h2 className="font-bold text-foreground">Liste von anderer Veranstaltung übernehmen</h2>
                <p className="text-sm text-muted-foreground">
                  Bereits eingetragene Artikel bleiben unverändert, fehlende werden ergänzt.
                </p>
                <div>
                  <Label htmlFor="need-copy">Vorlage</Label>
                  <select
                    id="need-copy"
                    value={copyFrom}
                    onChange={(e) => setCopyFrom(e.target.value)}
                    className={selectClass}
                    required
                  >
                    <option value="">Bitte wählen …</option>
                    {events.filter((entry) => entry.id !== eventId).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {formatEventDate(entry.date)} – {entry.title}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" size="sm" variant="outline" disabled={busy === "copy"} className="gap-1 self-start">
                  {busy === "copy" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                  Übernehmen
                </Button>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  )
}
