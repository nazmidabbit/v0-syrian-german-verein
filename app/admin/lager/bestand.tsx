"use client"

import React, { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  CheckCircle,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react"
import {
  INVENTORY_CATEGORIES,
  INVENTORY_CATEGORY_LABELS,
  INVENTORY_UNIT_SUGGESTIONS,
  MOVEMENT_TYPES,
  MOVEMENT_TYPE_LABELS,
  categoryLabel,
  formatEventDate,
  formatQuantity,
  isLowStock,
  type InventoryEvent,
  type InventoryItem,
  type InventoryLocation,
  type MovementType,
} from "@/lib/inventory"
import { lagerApi, parseQuantity, selectClass } from "./api"

interface Props {
  items: InventoryItem[]
  locations: InventoryLocation[]
  events: InventoryEvent[]
  reload: () => Promise<void>
  openLocations: () => void
}

export function BestandTab({ items, locations, events, reload, openLocations }: Props) {
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("")
  const [locationId, setLocationId] = useState("")
  const [onlyLow, setOnlyLow] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  // "new" = Formular fuer einen neuen Artikel, sonst die ID des bearbeiteten
  const [editing, setEditing] = useState<string | null>(null)
  const [bookingId, setBookingId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const activeLocations = useMemo(() => locations.filter((location) => location.is_active), [locations])
  const locationName = (id: string) => locations.find((location) => location.id === id)?.name || "Unbekannt"

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter((item) => {
      if (!showArchived && !item.is_active) return false
      if (category && item.category !== category) return false
      if (locationId && !item.stock.some((entry) => entry.location_id === locationId)) return false
      if (onlyLow && !isLowStock(item)) return false
      if (!term) return true
      return [item.name, item.name_ar, item.note].some((text) => (text || "").toLowerCase().includes(term))
    })
  }, [items, search, category, locationId, onlyLow, showArchived])

  const archivedCount = items.filter((item) => !item.is_active).length

  const toggleArchive = async (item: InventoryItem) => {
    setError("")
    setBusy(item.id)
    const result = await lagerApi(`/items/${item.id}`, "PATCH", { isActive: !item.is_active })
    if (result.ok) await reload()
    else setError(result.error)
    setBusy(null)
  }

  const remove = async (item: InventoryItem) => {
    if (
      !window.confirm(
        `Artikel "${item.name}" endgültig löschen? Bestand, alle Buchungen und Bedarfseinträge dieses Artikels gehen verloren. Tipp: Stattdessen archivieren.`,
      )
    ) {
      return
    }
    setError("")
    setBusy(item.id)
    const result = await lagerApi(`/items/${item.id}`, "DELETE")
    if (result.ok) await reload()
    else setError(result.error)
    setBusy(null)
  }

  if (locations.length === 0) {
    return (
      <div className="text-center py-16">
        <MapPin className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
        <p className="text-muted-foreground mb-6">
          Legen Sie zuerst mindestens einen Lagerort an (z. B. „Keller Vereinsheim“) – dort werden die Artikel eingebucht.
        </p>
        <Button onClick={openLocations} className="gap-1">
          <Plus className="h-4 w-4" /> Lagerort anlegen
        </Button>
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <div className="flex-1 min-w-[180px]">
          <Label htmlFor="item-search">Suche</Label>
          <Input
            id="item-search"
            type="search"
            placeholder="Artikelname …"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="filter-category">Kategorie</Label>
          <select
            id="filter-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={selectClass}
          >
            <option value="">Alle Kategorien</option>
            {INVENTORY_CATEGORIES.map((value) => (
              <option key={value} value={value}>{INVENTORY_CATEGORY_LABELS[value]}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="filter-location">Lagerort</Label>
          <select
            id="filter-location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className={selectClass}
          >
            <option value="">Alle Lagerorte</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>{location.name}</option>
            ))}
          </select>
        </div>
        {editing === null && (
          <Button
            size="sm"
            onClick={() => { setEditing("new"); setBookingId(null); setError(""); setNotice("") }}
            className="gap-1 h-9"
          >
            <Plus className="h-4 w-4" /> Artikel anlegen
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-2 mb-6 text-sm text-muted-foreground">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
          Nur unter Mindestbestand
        </label>
        {archivedCount > 0 && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Archivierte anzeigen ({archivedCount})
          </label>
        )}
        <span className="ml-auto">{visible.length} Artikel</span>
      </div>

      {error && (
        <p className="text-destructive text-sm bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 mb-6">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-sm bg-orange-50 text-orange-800 border border-orange-200 rounded-lg px-4 py-3 mb-6">
          {notice}
        </p>
      )}

      {editing === "new" && (
        <ItemForm
          locations={activeLocations}
          onClose={() => setEditing(null)}
          onSaved={async (stockBooked) => {
            await reload()
            setEditing(null)
            if (!stockBooked) {
              setNotice("Artikel angelegt, aber der Anfangsbestand konnte nicht gebucht werden. Bitte über „Buchen“ nachtragen.")
            }
          }}
        />
      )}

      {visible.length === 0 ? (
        <p className="text-center text-muted-foreground py-16">
          {items.length === 0
            ? "Noch keine Artikel. Legen Sie den ersten Artikel an."
            : "Keine Artikel passen zu diesem Filter."}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((item) => (
            <div key={item.id} className={`bg-muted rounded-xl p-4 ${item.is_active ? "" : "opacity-60"}`}>
              {editing === item.id ? (
                <ItemForm
                  item={item}
                  locations={activeLocations}
                  onClose={() => setEditing(null)}
                  onSaved={async () => { await reload(); setEditing(null) }}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <p className="font-semibold text-foreground">
                        {item.name}
                        {item.name_ar && (
                          <span className="text-sm font-normal text-muted-foreground ms-2" dir="rtl">
                            {item.name_ar}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {categoryLabel(item.category)}
                        {item.min_quantity > 0 && ` · Mindestbestand ${formatQuantity(item.min_quantity)} ${item.unit}`}
                        {!item.is_active && " · Archiviert"}
                      </p>
                      {item.note && <p className="text-sm text-muted-foreground mt-1">{item.note}</p>}
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-foreground leading-none">
                        {formatQuantity(item.total)}
                        <span className="text-sm font-normal text-muted-foreground ms-1">{item.unit}</span>
                      </p>
                      {isLowStock(item) && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 bg-orange-100 px-2 py-1 rounded-full mt-2">
                          <TriangleAlert className="h-3 w-3" /> Nachbestellen
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    {item.stock.length === 0 ? (
                      <span className="text-sm text-muted-foreground">Kein Bestand</span>
                    ) : (
                      item.stock.map((entry) => (
                        <span
                          key={entry.location_id}
                          className="inline-flex items-center gap-1 text-xs bg-background border border-border px-2 py-1 rounded-full"
                        >
                          <MapPin className="h-3 w-3 text-primary" />
                          {locationName(entry.location_id)}: <strong>{formatQuantity(entry.quantity)}</strong>
                        </span>
                      ))
                    )}
                    <div className="flex gap-2 ms-auto">
                      <Button
                        size="sm"
                        onClick={() => { setBookingId(bookingId === item.id ? null : item.id); setError("") }}
                        className="gap-1"
                      >
                        <ArrowLeftRight className="h-4 w-4" /> Buchen
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setEditing(item.id); setBookingId(null) }}
                        aria-label={`${item.name} bearbeiten`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === item.id}
                        onClick={() => toggleArchive(item)}
                        aria-label={item.is_active ? `${item.name} archivieren` : `${item.name} wiederherstellen`}
                        title={item.is_active ? "Archivieren" : "Wiederherstellen"}
                      >
                        {item.is_active ? <Archive className="h-4 w-4" /> : <ArchiveRestore className="h-4 w-4" />}
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busy === item.id}
                        onClick={() => remove(item)}
                        aria-label={`${item.name} löschen`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {bookingId === item.id && (
                    <BookingForm
                      item={item}
                      locations={locations}
                      events={events}
                      onClose={() => setBookingId(null)}
                      onBooked={async () => { await reload(); setBookingId(null) }}
                    />
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Artikel anlegen / bearbeiten
// ---------------------------------------------------------------------------

function ItemForm({
  item,
  locations,
  onClose,
  onSaved,
}: {
  item?: InventoryItem
  locations: InventoryLocation[]
  onClose: () => void
  onSaved: (stockBooked: boolean) => Promise<void>
}) {
  const [name, setName] = useState(item?.name || "")
  const [nameAr, setNameAr] = useState(item?.name_ar || "")
  const [category, setCategory] = useState(item?.category || "sonstiges")
  const [unit, setUnit] = useState(item?.unit || "Stück")
  const [minQuantity, setMinQuantity] = useState(item ? String(item.min_quantity) : "0")
  const [note, setNote] = useState(item?.note || "")
  const [initialQuantity, setInitialQuantity] = useState("")
  const [locationId, setLocationId] = useState(locations[0]?.id || "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")

    const min = parseQuantity(minQuantity || "0")
    if (!Number.isFinite(min) || min < 0) {
      setError("Bitte einen gültigen Mindestbestand angeben.")
      return
    }

    const payload: Record<string, unknown> = {
      name: name.trim(),
      nameAr: nameAr.trim(),
      category,
      unit: unit.trim() || "Stück",
      minQuantity: min,
      note: note.trim(),
    }

    if (!item && initialQuantity.trim()) {
      const initial = parseQuantity(initialQuantity)
      if (!Number.isFinite(initial) || initial <= 0 || !locationId) {
        setError("Bitte Anfangsbestand (größer 0) und Lagerort angeben – oder das Feld leer lassen.")
        return
      }
      payload.initialQuantity = initial
      payload.locationId = locationId
    }

    setSaving(true)
    const result = item
      ? await lagerApi(`/items/${item.id}`, "PATCH", payload)
      : await lagerApi<{ stockBooked: boolean }>("/items", "POST", payload)
    if (result.ok) {
      await onSaved(item ? true : (result.data as { stockBooked: boolean } | null)?.stockBooked !== false)
    } else {
      setError(result.error)
    }
    setSaving(false)
  }

  const prefix = item ? `item-${item.id}` : "item-new"

  return (
    <form onSubmit={save} className={`flex flex-col gap-4 ${item ? "" : "bg-muted rounded-xl p-6 mb-8"}`}>
      <h2 className="text-lg font-bold text-foreground">{item ? "Artikel bearbeiten" : "Neuer Artikel"}</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor={`${prefix}-name`}>Name (Deutsch) *</Label>
          <Input
            id={`${prefix}-name`}
            placeholder="z. B. Wasser still 1,5 l"
            minLength={2}
            maxLength={150}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-name-ar`}>Name (Arabisch)</Label>
          <Input
            id={`${prefix}-name-ar`}
            dir="rtl"
            maxLength={150}
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-category`}>Kategorie</Label>
          <select
            id={`${prefix}-category`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={selectClass}
          >
            {INVENTORY_CATEGORIES.map((value) => (
              <option key={value} value={value}>{INVENTORY_CATEGORY_LABELS[value]}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`${prefix}-unit`}>Einheit</Label>
          <Input
            id={`${prefix}-unit`}
            list="inventory-units"
            maxLength={30}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
          <datalist id="inventory-units">
            {INVENTORY_UNIT_SUGGESTIONS.map((value) => <option key={value} value={value} />)}
          </datalist>
        </div>
        <div>
          <Label htmlFor={`${prefix}-min`}>Mindestbestand (0 = keine Warnung)</Label>
          <Input
            id={`${prefix}-min`}
            inputMode="decimal"
            value={minQuantity}
            onChange={(e) => setMinQuantity(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-note`}>Notiz</Label>
          <Input
            id={`${prefix}-note`}
            placeholder="Lieferant, Haltbarkeit, Besonderheiten …"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {!item && (
          <>
            <div>
              <Label htmlFor={`${prefix}-initial`}>Anfangsbestand (optional)</Label>
              <Input
                id={`${prefix}-initial`}
                inputMode="decimal"
                placeholder="z. B. 24"
                value={initialQuantity}
                onChange={(e) => setInitialQuantity(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor={`${prefix}-location`}>Lagerort für den Anfangsbestand</Label>
              <select
                id={`${prefix}-location`}
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className={selectClass}
              >
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving} className="gap-1">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
          Speichern
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose} className="gap-1">
          <X className="h-4 w-4" /> Abbrechen
        </Button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Zugang / Abgang / Umlagerung buchen
// ---------------------------------------------------------------------------

function BookingForm({
  item,
  locations,
  events,
  onClose,
  onBooked,
}: {
  item: InventoryItem
  locations: InventoryLocation[]
  events: InventoryEvent[]
  onClose: () => void
  onBooked: () => Promise<void>
}) {
  // Ziel: nur aktive Lagerorte. Quelle: nur Lagerorte, an denen der Artikel liegt.
  const targets = locations.filter((location) => location.is_active)
  const sources = item.stock
    .map((entry) => ({ entry, location: locations.find((location) => location.id === entry.location_id) }))
    .filter((row) => row.location)

  const [type, setType] = useState<MovementType>("in")
  const [quantity, setQuantity] = useState("")
  const [fromId, setFromId] = useState(sources[0]?.entry.location_id || "")
  const [toId, setToId] = useState(targets[0]?.id || "")
  const [eventId, setEventId] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const needsFrom = type !== "in"
  const needsTo = type !== "out"
  const available = sources.find((row) => row.entry.location_id === fromId)?.entry.quantity || 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")

    const amount = parseQuantity(quantity)
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Bitte eine Menge größer 0 angeben.")
      return
    }
    if (needsFrom && !fromId) {
      setError("Dieser Artikel hat keinen Bestand, der ausgebucht werden könnte.")
      return
    }
    if (needsFrom && amount > available) {
      setError(`An diesem Lagerort sind nur ${formatQuantity(available)} ${item.unit} vorhanden.`)
      return
    }
    if (needsTo && !toId) {
      setError("Bitte einen Lagerort wählen.")
      return
    }
    if (type === "transfer" && fromId === toId) {
      setError("Quelle und Ziel müssen verschieden sein.")
      return
    }

    setSaving(true)
    const result = await lagerApi("/movements", "POST", {
      itemId: item.id,
      type,
      quantity: amount,
      fromLocationId: needsFrom ? fromId : undefined,
      toLocationId: needsTo ? toId : undefined,
      eventId: eventId || undefined,
      note: note.trim(),
    })
    if (result.ok) await onBooked()
    else setError(result.error)
    setSaving(false)
  }

  const prefix = `book-${item.id}`

  return (
    <form onSubmit={submit} className="mt-4 pt-4 border-t border-border flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <Label htmlFor={`${prefix}-type`}>Buchungsart</Label>
          <select
            id={`${prefix}-type`}
            value={type}
            onChange={(e) => setType(e.target.value as MovementType)}
            className={selectClass}
          >
            {MOVEMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {MOVEMENT_TYPE_LABELS[value]}
                {value === "in" ? " (einlagern)" : value === "out" ? " (entnehmen)" : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`${prefix}-quantity`}>Menge ({item.unit}) *</Label>
          <Input
            id={`${prefix}-quantity`}
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            required
          />
        </div>
        {needsFrom && (
          <div>
            <Label htmlFor={`${prefix}-from`}>Von Lagerort</Label>
            <select
              id={`${prefix}-from`}
              value={fromId}
              onChange={(e) => setFromId(e.target.value)}
              className={selectClass}
            >
              {sources.length === 0 && <option value="">Kein Bestand vorhanden</option>}
              {sources.map(({ entry, location }) => (
                <option key={entry.location_id} value={entry.location_id}>
                  {location!.name} (vorhanden: {formatQuantity(entry.quantity)})
                </option>
              ))}
            </select>
          </div>
        )}
        {needsTo && (
          <div>
            <Label htmlFor={`${prefix}-to`}>{type === "transfer" ? "Nach Lagerort" : "Lagerort"}</Label>
            <select
              id={`${prefix}-to`}
              value={toId}
              onChange={(e) => setToId(e.target.value)}
              className={selectClass}
            >
              {targets.length === 0 && <option value="">Kein aktiver Lagerort</option>}
              {targets.map((location) => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </div>
        )}
        {type !== "transfer" && (
          <div>
            <Label htmlFor={`${prefix}-event`}>
              {type === "out" ? "Für Veranstaltung (optional)" : "Rückgabe von Veranstaltung (optional)"}
            </Label>
            <select
              id={`${prefix}-event`}
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              className={selectClass}
            >
              <option value="">Keine Veranstaltung</option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {formatEventDate(event.date)} – {event.title}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <Label htmlFor={`${prefix}-note`}>Notiz</Label>
          <Input
            id={`${prefix}-note`}
            placeholder={type === "in" ? "Einkauf, Spende …" : type === "out" ? "Verbrauch, defekt …" : ""}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving} className="gap-1">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
          Buchen
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose} className="gap-1">
          <X className="h-4 w-4" /> Abbrechen
        </Button>
      </div>
    </form>
  )
}
