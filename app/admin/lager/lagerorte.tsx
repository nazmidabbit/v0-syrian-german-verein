"use client"

import React, { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CheckCircle, Loader2, Pencil, Plus, Trash2, X, XCircle } from "lucide-react"
import { formatQuantity, type InventoryItem, type InventoryLocation } from "@/lib/inventory"
import { lagerApi } from "./api"

interface Props {
  items: InventoryItem[]
  locations: InventoryLocation[]
  reload: () => Promise<void>
}

export function LagerorteTab({ items, locations, reload }: Props) {
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")

  const startCreate = () => {
    setEditingId(null)
    setName("")
    setDescription("")
    setShowForm(true)
    setError("")
  }

  const startEdit = (location: InventoryLocation) => {
    setEditingId(location.id)
    setName(location.name)
    setDescription(location.description || "")
    setShowForm(true)
    setError("")
  }

  const run = async (key: string, action: () => ReturnType<typeof lagerApi>, onSuccess?: () => void) => {
    setError("")
    setBusy(key)
    const result = await action()
    if (result.ok) {
      await reload()
      onSuccess?.()
    } else {
      setError(result.error)
    }
    setBusy(null)
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { name: name.trim(), description: description.trim() }
    run(
      "form",
      () =>
        editingId
          ? lagerApi(`/locations/${editingId}`, "PATCH", payload)
          : lagerApi("/locations", "POST", payload),
      () => setShowForm(false),
    )
  }

  const remove = (location: InventoryLocation) => {
    if (!window.confirm(`Lagerort "${location.name}" endgültig löschen?`)) return
    run(location.id, () => lagerApi(`/locations/${location.id}`, "DELETE"))
  }

  // Was liegt an einem Lagerort
  const contents = (locationId: string) =>
    items
      .map((item) => ({ item, entry: item.stock.find((stock) => stock.location_id === locationId) }))
      .filter((row) => row.entry)

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <p className="text-sm text-muted-foreground">
          {locations.length} Lagerorte · Inaktive stehen bei neuen Buchungen nicht zur Auswahl
        </p>
        {!showForm && (
          <Button size="sm" onClick={startCreate} className="gap-1">
            <Plus className="h-4 w-4" /> Lagerort anlegen
          </Button>
        )}
      </div>

      {error && (
        <p className="text-destructive text-sm bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 mb-6">
          {error}
        </p>
      )}

      {showForm && (
        <form onSubmit={save} className="bg-muted rounded-xl p-6 mb-8 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-foreground">
            {editingId ? "Lagerort bearbeiten" : "Neuer Lagerort"}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="location-name">Name *</Label>
              <Input
                id="location-name"
                placeholder="z. B. Keller Vereinsheim, Regal 2"
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="location-description">Beschreibung</Label>
              <Input
                id="location-description"
                placeholder="Adresse, Schlüssel, Ansprechperson …"
                maxLength={300}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy !== null} className="gap-1">
              {busy === "form" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              Speichern
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowForm(false)} className="gap-1">
              <X className="h-4 w-4" /> Abbrechen
            </Button>
          </div>
        </form>
      )}

      {locations.length === 0 ? (
        <p className="text-center text-muted-foreground py-16">
          Noch keine Lagerorte. Legen Sie zuerst einen Lagerort an – danach können Artikel eingebucht werden.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {locations.map((location) => {
            const rows = contents(location.id)
            return (
              <div key={location.id} className={`bg-muted rounded-xl p-4 ${location.is_active ? "" : "opacity-60"}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <p className="font-semibold text-foreground">{location.name}</p>
                    {location.description && (
                      <p className="text-sm text-muted-foreground">{location.description}</p>
                    )}
                  </div>
                  <span
                    className={`text-xs font-semibold px-3 py-1 rounded-full ${
                      location.is_active ? "bg-green-100 text-green-800" : "bg-gray-200 text-gray-600"
                    }`}
                  >
                    {location.is_active ? "Aktiv" : "Inaktiv"}
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => startEdit(location)} className="gap-1">
                      <Pencil className="h-4 w-4" /> Bearbeiten
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === location.id}
                      onClick={() =>
                        run(location.id, () =>
                          lagerApi(`/locations/${location.id}`, "PATCH", { isActive: !location.is_active }),
                        )
                      }
                      className="gap-1"
                    >
                      {location.is_active ? <XCircle className="h-4 w-4" /> : <CheckCircle className="h-4 w-4" />}
                      {location.is_active ? "Deaktivieren" : "Aktivieren"}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy === location.id}
                      onClick={() => remove(location)}
                      aria-label={`Lagerort ${location.name} löschen`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground mt-3">
                  {rows.length === 0
                    ? "Hier liegt zurzeit nichts."
                    : rows
                        .map(({ item, entry }) => `${item.name}: ${formatQuantity(entry!.quantity)} ${item.unit}`)
                        .join(" · ")}
                </p>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
