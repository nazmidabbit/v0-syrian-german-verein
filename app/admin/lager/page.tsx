"use client"

import React, { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { ClipboardCheck, History, Loader2, LogIn, MapPin, Package, Shield, Warehouse } from "lucide-react"
import {
  isLowStock,
  type InventoryEvent,
  type InventoryItem,
  type InventoryLocation,
} from "@/lib/inventory"
import { lagerApi } from "./api"
import { BestandTab } from "./bestand"
import { BedarfTab } from "./bedarf"
import { ProtokollTab } from "./protokoll"
import { LagerorteTab } from "./lagerorte"

interface Overview {
  locations: InventoryLocation[]
  items: InventoryItem[]
  events: InventoryEvent[]
}

const TABS = [
  { id: "bestand", label: "Bestand", icon: Package },
  { id: "bedarf", label: "Veranstaltungsbedarf", icon: ClipboardCheck },
  { id: "protokoll", label: "Buchungen", icon: History },
  { id: "lagerorte", label: "Lagerorte", icon: MapPin },
] as const

type TabId = (typeof TABS)[number]["id"]

export default function AdminLagerPage() {
  const [checking, setChecking] = useState(true)
  const [authenticated, setAuthenticated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [accessError, setAccessError] = useState("")
  const [overview, setOverview] = useState<Overview>({ locations: [], items: [], events: [] })
  const [tab, setTab] = useState<TabId>("bestand")

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/check")
      if (res.ok) setAuthenticated(true)
    } catch {
      // not authenticated
    } finally {
      setChecking(false)
    }
  }, [])

  // Nach jeder Aenderung neu laden: Bestaende haengen an mehreren Tabellen
  const reload = useCallback(async () => {
    const result = await lagerApi<Overview>("")
    if (result.ok && result.data) {
      setOverview(result.data)
      setAccessError("")
    } else {
      setAccessError(result.status === 403 ? "Keine Berechtigung für das Lager." : result.error)
    }
    setLoading(false)
  }, [])

  useEffect(() => { checkAuth() }, [checkAuth])
  useEffect(() => { if (authenticated) reload() }, [authenticated, reload])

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

  if (!authenticated) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center">
            <LogIn className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            <h1 className="text-2xl font-bold mb-2">Anmeldung erforderlich</h1>
            <p className="text-muted-foreground mb-6">Bitte melden Sie sich im Admin-Bereich an.</p>
            <Button asChild>
              <Link href="/admin">Zum Admin-Login</Link>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  if (accessError) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center max-w-lg">
            <Shield className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            <h1 className="text-2xl font-bold mb-2">Lager nicht verfügbar</h1>
            <p className="text-muted-foreground">{accessError}</p>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  const activeItems = overview.items.filter((item) => item.is_active)
  const lowCount = activeItems.filter(isLowStock).length

  return (
    <div className="min-h-screen flex flex-col">
      <div className="print:hidden">
        <Header />
      </div>

      <main id="main" className="flex-1 pt-20 print:pt-0">
        <section className="py-16 px-6 bg-secondary print:hidden">
          <div className="max-w-5xl mx-auto text-center">
            <Warehouse className="h-12 w-12 text-primary mx-auto mb-4" />
            <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">Lager</h1>
            <p className="text-xl text-muted-foreground">
              Artikel, Lagerorte und Bedarf je Veranstaltung
            </p>
            {!loading && (
              <p className="text-sm text-muted-foreground mt-3">
                {activeItems.length} Artikel · {overview.locations.length} Lagerorte
                {lowCount > 0 && (
                  <span className="text-orange-600 font-semibold"> · {lowCount} unter Mindestbestand</span>
                )}
              </p>
            )}
          </div>
        </section>

        <section className="py-10 px-6 bg-background print:p-0">
          <div className="max-w-5xl mx-auto">
            <div className="flex flex-wrap gap-2 mb-8 print:hidden" role="tablist">
              {TABS.map((entry) => (
                <Button
                  key={entry.id}
                  role="tab"
                  aria-selected={tab === entry.id}
                  size="sm"
                  variant={tab === entry.id ? "default" : "outline"}
                  onClick={() => setTab(entry.id)}
                  className="gap-1"
                >
                  <entry.icon className="h-4 w-4" /> {entry.label}
                </Button>
              ))}
            </div>

            {loading ? (
              <div className="flex justify-center py-20">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : tab === "bestand" ? (
              <BestandTab
                items={overview.items}
                locations={overview.locations}
                events={overview.events}
                reload={reload}
                openLocations={() => setTab("lagerorte")}
              />
            ) : tab === "bedarf" ? (
              <BedarfTab items={overview.items} events={overview.events} />
            ) : tab === "protokoll" ? (
              <ProtokollTab items={overview.items} events={overview.events} />
            ) : (
              <LagerorteTab items={overview.items} locations={overview.locations} reload={reload} />
            )}
          </div>
        </section>
      </main>

      <div className="print:hidden">
        <Footer />
      </div>
    </div>
  )
}
