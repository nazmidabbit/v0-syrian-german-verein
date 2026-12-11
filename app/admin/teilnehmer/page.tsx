"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  UserPlus,
  CalendarDays,
  CalendarX,
  CheckCheck,
  ChevronLeft,
  Download,
  ChevronRight,
  Loader2,
  LogIn,
  Pause,
  Play,
  FilterX,
  Presentation,
  Search,
  Shield,
  UserCheck,
  Users,
  X,
} from "lucide-react"
import {
  detailFields,
  fieldValue,
  FILTER_FIELDS,
  filterOptions,
  highlightFields,
  listValues,
  matchesFilters,
  matchesSearch,
  participantInitials,
  participantName,
  participantNameAr,
  participantNumber,
  participantInvitation,
  participantNumberTo,
  participantPersons,
  sortParticipants,
  PARTICIPANT_SORTS,
  type ParticipantSort,
  participantSharedAt,
  participantSharedBy,
  kurzName,
  photoField,
  type FilterValues,
  type Participant,
  type ParticipantField,
} from "@/lib/participants"
import { SUBMISSION_STATUS_LABELS, personsField, type SubmissionStatus } from "@/lib/forms"
import { ParticipantQrShare } from "@/components/participant-qr-share"
import { ParticipantShareButton } from "@/components/participant-share-button"
import { ParticipantBulkShare } from "@/components/participant-bulk-share"
import { ParticipantNameEdit } from "@/components/participant-name-edit"
import type { CardData } from "@/lib/participant-card"

interface FormOption {
  id: string
  title: string
  submission_count: number
}

interface EventInfo {
  title: string
  title_ar: string
  date: string
}

interface FormInfo {
  title: string
  title_ar: string
}

const STATUS_DOT: Record<SubmissionStatus, string> = {
  confirmed: "bg-green-500",
  waitlist: "bg-orange-500",
  cancelled: "bg-muted-foreground",
}

// Wie lange eine Person in der Vollbild-Anzeige stehen bleibt
const SLIDE_MS = 6000

// Inhalt des QR-Codes. Bewusst die konfigurierte Adresse und nicht die des
// Browsers — ein auf localhost erzeugter Ausweis soll am Eingang trotzdem
// auf sygs.de zeigen.
const checkInUrl = (id: string) => {
  const base = process.env.NEXT_PUBLIC_BASE_URL || (typeof window === "undefined" ? "" : window.location.origin)
  return `${base.replace(/\/$/, "")}/admin/einlass?c=${id}`
}

export default function AdminParticipantsPage() {
  const [forms, setForms] = useState<FormOption[]>([])
  const [formId, setFormId] = useState("")
  const [event, setEvent] = useState<EventInfo | null>(null)
  // Uhrzeit und Adresse aus den Formular-Einstellungen, fuer das Ausweis-Bild
  const [where, setWhere] = useState({ time: "", venue: "" })
  const [form, setForm] = useState<FormInfo | null>(null)
  const [fields, setFields] = useState<ParticipantField[]>([])
  const [participants, setParticipants] = useState<Participant[]>([])

  const [authenticated, setAuthenticated] = useState(false)
  const [checking, setChecking] = useState(true)
  const [loading, setLoading] = useState(true)
  const [accessError, setAccessError] = useState("")

  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<ParticipantSort>("nr")
  // Kacheln fuers Auge, Liste fuer den Ueberblick ueber viele Anmeldungen
  const [view, setView] = useState<"cards" | "compact" | "list">("cards")

  // Gewaehlte Ansicht und Sortierung ueberleben das Neuladen
  useEffect(() => {
    try {
      const v = localStorage.getItem("teilnehmer:view")
      const s = localStorage.getItem("teilnehmer:sort")
      if (v === "cards" || v === "compact" || v === "list") setView(v)
      if (s && PARTICIPANT_SORTS.some((o) => o.value === s)) setSort(s as ParticipantSort)
    } catch {
      // ohne Speicher gilt die Voreinstellung
    }
  }, [])
  const chooseView = (v: "cards" | "compact" | "list") => {
    setView(v)
    try { localStorage.setItem("teilnehmer:view", v) } catch {}
  }
  const chooseSort = (s: ParticipantSort) => {
    setSort(s)
    try { localStorage.setItem("teilnehmer:sort", s) } catch {}
  }
  const [statusFilter, setStatusFilter] = useState<"" | SubmissionStatus>("confirmed")
  // Wer ist schon eingeladen, wer noch nicht? Die Frage stellt sich beim
  // Verteilen staendig, deshalb ein eigener Filter statt einer Suche.
  const [inviteFilter, setInviteFilter] = useState<"" | "invited" | "open">("")
  // Auswahlfilter je Feld: {sportart: "Fußball · كرة القدم", …}
  const [fieldFilters, setFieldFilters] = useState<FilterValues>({})
  const [detailOf, setDetailOf] = useState<Participant | null>(null)

  // Vollbild-Anzeige
  const [showing, setShowing] = useState(false)
  const [slide, setSlide] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [controlsVisible, setControlsVisible] = useState(true)
  const stageRef = useRef<HTMLDivElement | null>(null)

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/check")
      if (res.ok) setAuthenticated(true)
    } catch {
      // nicht angemeldet
    } finally {
      setChecking(false)
    }
  }, [])

  const loadForms = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/participants")
      if (!res.ok) {
        setAccessError("Keine Berechtigung für Teilnehmer.")
        setLoading(false)
        return
      }
      const data = await res.json()
      const list: FormOption[] = data.forms || []
      setForms(list)
      // Vorauswahl: das jüngste Formular, das überhaupt Anmeldungen hat
      const preferred = list.find((f) => f.submission_count > 0) || list[0]
      if (preferred) setFormId(preferred.id)
      else setLoading(false)
    } catch {
      setAccessError("Fehler beim Laden.")
      setLoading(false)
    }
  }, [])

  const loadParticipants = useCallback(async (id: string) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/participants/${id}`)
      if (!res.ok) {
        setAccessError("Teilnehmer konnten nicht geladen werden.")
        return
      }
      const data = await res.json()
      setEvent(data.event)
      setWhere({ time: data.where?.time || "", venue: data.where?.venue || "" })
      setForm(data.form)
      setFields(data.fields || [])
      setParticipants(data.participants || [])
      setAccessError("")
    } catch {
      setAccessError("Fehler beim Laden.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { checkAuth() }, [checkAuth])
  useEffect(() => { if (authenticated) loadForms() }, [authenticated, loadForms])
  useEffect(() => { if (formId) loadParticipants(formId) }, [formId, loadParticipants])

  const photo = useMemo(() => photoField(fields), [fields])
  // Die Personenzahl hat ihre eigene Anzeige und braucht keine zweite Spalte
  const highlights = useMemo(
    () => highlightFields(fields).filter((f) => f.field_key !== personsField(fields)?.field_key),
    [fields],
  )
  const details = useMemo(() => detailFields(fields), [fields])

  const visible = useMemo(
    () =>
      sortParticipants(
        participants
          .filter((p) => (statusFilter ? p.status === statusFilter : true))
          .filter((p) => {
            if (!inviteFilter) return true
            const eingeladen = Boolean(participantSharedAt(p))
            return inviteFilter === "invited" ? eingeladen : !eingeladen
          })
          .filter((p) => matchesFilters(p, fieldFilters))
          .filter((p) => matchesSearch(fields, p, search)),
        fields,
        sort,
      ),
    [participants, statusFilter, inviteFilter, fieldFilters, search, fields, sort],
  )

  // Personen statt Anmeldungen — nur aussagekraeftig, wenn Gruppen vorkommen
  const personsVisible = useMemo(
    () => visible.reduce((sum, p) => sum + participantPersons(p, fields), 0),
    [visible, fields],
  )
  const personsConfirmed = useMemo(
    () =>
      participants
        .filter((p) => p.status === "confirmed")
        .reduce((sum, p) => sum + participantPersons(p, fields), 0),
    [participants, fields],
  )

  const activeFilters = useMemo(
    () =>
      Object.values(fieldFilters).filter(Boolean).length +
      (search ? 1 : 0) +
      (inviteFilter ? 1 : 0),
    [fieldFilters, search, inviteFilter],
  )

  const resetFilters = useCallback(() => {
    setFieldFilters({})
    setSearch("")
    setInviteFilter("")
  }, [])

  // Alle Zahlen aus der Liste abgeleitet statt mitgezaehlt — so koennen sie
  // nach einer Absage oder einem Versand gar nicht erst auseinanderlaufen
  const stats = useMemo(
    () => ({
      total: participants.length,
      confirmed: participants.filter((p) => p.status === "confirmed").length,
      waitlist: participants.filter((p) => p.status === "waitlist").length,
      cancelled: participants.filter((p) => p.status === "cancelled").length,
      checkedIn: participants.filter((p) => p.checked_in_at).length,
      qrShared: participants.filter((p) => participantSharedAt(p)).length,
    }),
    [participants],
  )

  // Wie viele Einladungen hat wer uebernommen? Wer vor dieser Aufzeichnung
  // verschickt hat, steht unter "ohne Angabe" — das ist keine Null, sondern
  // schlicht nicht festgehalten.
  const einladerStand = useMemo(() => {
    const zaehler = new Map<string, number>()
    let ohneAngabe = 0
    for (const p of participants) {
      if (!participantSharedAt(p)) continue
      const wer = participantSharedBy(p)
      if (wer) zaehler.set(wer, (zaehler.get(wer) || 0) + 1)
      else ohneAngabe += 1
    }
    const liste = [...zaehler.entries()]
      .map(([name, count]) => ({ name: kurzName(name), count }))
      .sort((a, b) => b.count - a.count)
    if (ohneAngabe > 0) liste.push({ name: "ohne Angabe", count: ohneAngabe })
    return liste
  }, [participants])

  // Nach dem Teilen sofort sichtbar machen, ohne die ganze Liste neu zu laden
  const markManyShared = useCallback((ids: string[], sharedAt = new Date().toISOString()) => {
    const treffer = new Set(ids)
    const apply = (p: Participant) =>
      treffer.has(p.id) && !participantSharedAt(p)
        ? { ...p, data: { ...p.data, qr_geteilt_am: sharedAt } }
        : p

    setParticipants((list) => list.map(apply))
    setDetailOf((current) => (current ? apply(current) : current))
  }, [])

  const markShared = useCallback(
    (id: string, sharedAt: string) => markManyShared([id], sharedAt),
    [markManyShared],
  )

  // Ein geaenderter Teilnehmer ersetzt sich in Liste und Detailfenster
  const ersetzeTeilnehmer = useCallback((geaendert: Participant) => {
    const apply = (p: Participant) => (p.id === geaendert.id ? geaendert : p)
    setParticipants((list) => list.map(apply))
    setDetailOf((current) => (current ? apply(current) : current))
  }, [])

  // Absagen und Wiederanmelden. Die Person bleibt mit ihrer Nummer stehen —
  // sonst muesste man gedruckte Ausweise nachziehen. Endgueltiges Loeschen
  // gibt es weiterhin nur auf der Ergebnisseite.
  const [statusBusy, setStatusBusy] = useState("")

  // Teilnehmer von Hand anlegen — fuer Gaeste, die sich nicht online anmelden
  const [adding, setAdding] = useState(false)
  const [addBusy, setAddBusy] = useState(false)
  const [addError, setAddError] = useState("")
  const [addForm, setAddForm] = useState({ firstName: "", lastName: "", persons: "1", email: "", free: true, sendMail: true })

  const submitAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    setAddError("")
    if (!addForm.firstName.trim()) {
      setAddError("Bitte mindestens den Vornamen eintragen.")
      return
    }
    const addEmail = addForm.email.trim()
    if (addEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addEmail)) {
      setAddError("Die E-Mail-Adresse ist nicht vollständig. Du kannst das Feld auch leer lassen.")
      return
    }
    setAddBusy(true)
    try {
      const res = await fetch("/api/admin/participants/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          formId,
          firstName: addForm.firstName.trim(),
          lastName: addForm.lastName.trim(),
          persons: Number(addForm.persons) || 1,
          email: addForm.email.trim(),
          free: addForm.free,
          sendMail: addForm.sendMail && Boolean(addForm.email.trim()),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.participant) {
        setAddError(data.error || "Anlegen fehlgeschlagen.")
        return
      }
      setParticipants((list) => [...list, data.participant])
      setAdding(false)
      setAddForm({ firstName: "", lastName: "", persons: "1", email: "", free: true, sendMail: true })
      // Gleich oeffnen: dort stehen Nummer und QR-Code zum Zeigen oder Teilen
      setDetailOf(data.participant)
      if (data.mailError) alert("Der Teilnehmer ist angelegt, aber die E-Mail konnte nicht gesendet werden.")
    } catch {
      setAddError("Verbindungsfehler — bitte erneut versuchen.")
    } finally {
      setAddBusy(false)
    }
  }
  const setParticipantStatus = useCallback(
    async (p: Participant, status: SubmissionStatus) => {
      setStatusBusy(p.id)
      try {
        const res = await fetch("/api/admin/participants/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ formId, id: p.id, status }),
        })
        if (!res.ok) {
          setAccessError("Status konnte nicht geändert werden.")
          return
        }
        const { participant } = await res.json()
        const apply = (current: Participant) =>
          current.id === participant.id ? (participant as Participant) : current
        setParticipants((list) => list.map(apply))
        setDetailOf((current) => (current ? apply(current) : current))
      } catch {
        setAccessError("Status konnte nicht geändert werden.")
      } finally {
        setStatusBusy("")
      }
    },
    [formId],
  )

  // Vollbild zeigt nur bestätigte Anmeldungen — Wartelisten und Stornos
  // gehören nicht auf eine Leinwand
  const stageList = useMemo(
    () => participants.filter((p) => p.status === "confirmed"),
    [participants],
  )

  const total = stageList.length

  const startShow = async () => {
    if (total === 0) return
    setSlide(0)
    setPlaying(true)
    setShowing(true)
    try {
      await stageRef.current?.requestFullscreen?.()
    } catch {
      // Ohne Vollbild läuft die Anzeige trotzdem
    }
  }

  const stopShow = useCallback(() => {
    setShowing(false)
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
  }, [])

  // Automatisch weiterblättern; respektiert die Systemeinstellung
  // "Bewegung reduzieren"
  useEffect(() => {
    if (!showing || !playing || total === 0) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const timer = window.setInterval(
      () => setSlide((i) => (i + 1) % total),
      reduced ? SLIDE_MS * 2 : SLIDE_MS,
    )
    return () => window.clearInterval(timer)
  }, [showing, playing, total])

  // Steuerung per Tastatur, damit am Beamer keine Maus nötig ist
  useEffect(() => {
    if (!showing) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopShow()
      if (e.key === "ArrowRight") setSlide((i) => (i + 1) % total)
      if (e.key === "ArrowLeft") setSlide((i) => (i - 1 + total) % total)
      if (e.key === " ") {
        e.preventDefault()
        setPlaying((p) => !p)
      }
    }
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setShowing(false)
    }
    window.addEventListener("keydown", onKey)
    document.addEventListener("fullscreenchange", onFullscreenChange)
    return () => {
      window.removeEventListener("keydown", onKey)
      document.removeEventListener("fullscreenchange", onFullscreenChange)
    }
  }, [showing, total, stopShow])

  // Steuerung nach Ruhe ausblenden — am Beamer soll nur die Person zu sehen sein
  useEffect(() => {
    if (!showing) return
    let timer = 0
    const wake = () => {
      setControlsVisible(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setControlsVisible(false), 3000)
    }
    wake()
    window.addEventListener("mousemove", wake)
    window.addEventListener("keydown", wake)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("mousemove", wake)
      window.removeEventListener("keydown", wake)
    }
  }, [showing])

  const photoUrl = (p: Participant) => {
    if (!photo) return ""
    const value = p.data[photo.field_key]
    return typeof value === "string" && value.startsWith("http") ? value : ""
  }

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })

  // Ueberschrift des Ausweises. Bei manchen Veranstaltungen ist nur eine
  // Sprache gepflegt — dann nimmt der Ausweis den Titel des Formulars, der
  // in aller Regel beide traegt.
  const titel =
    event?.title && event?.title_ar
      ? { de: event.title, ar: event.title_ar }
      : form?.title && form?.title_ar
        ? { de: form.title, ar: form.title_ar }
        : { de: event?.title || form?.title || "", ar: event?.title_ar || form?.title_ar || "" }

  // Angaben fuer den Ausweis — in der Liste und in der Detailansicht dieselben
  const cardOf = (p: Participant): CardData => ({
    url: checkInUrl(p.id),
    // Sondereinladung fuer mehrere Personen: der ganze Block, "E-42–45"
    nr:
      participantInvitation(p) && participantNumberTo(p)
        ? `${participantNumber(p)}–${participantNumberTo(p)}`
        : participantNumber(p),
    name: participantName(fields, p),
    nameAr: participantNameAr(p),
    meta: [fieldValue(p, "sportart"), fieldValue(p, "ehrung_ar")],
    eventTitle: titel.de,
    eventTitleAr: titel.ar,
    eventDate: event ? formatDate(event.date) : "",
    eventTime: where.time,
    venue: where.venue,
    invitation: Boolean(participantInvitation(p)),
    persons: participantPersons(p, fields),
  })

  // Namensliste mit Nummern als CSV — genau das, was gerade gefiltert und
  // sortiert zu sehen ist. Mit BOM, damit Excel Umlaute und Arabisch liest.
  const exportCsv = () => {
    // Namen kommen aus dem oeffentlichen Formular: was wie eine Formel
    // beginnt, darf Excel nicht ausfuehren
    const cell = (value: string) =>
      '"' + (/^[=+\-@\t\r]/.test(value) ? "'" + value : value).replace(/"/g, '""') + '"'
    const header = ["Nr.", "Name", "Name (arabisch)", "Personen", "Status", "Eingecheckt"]
    const rows = visible.map((p) => {
      const nr = participantNumber(p)
      const nrTo = participantNumberTo(p)
      return [
        nr && nrTo ? `${nr}–${nrTo}` : nr,
        participantName(fields, p),
        participantNameAr(p),
        String(participantPersons(p, fields)),
        SUBMISSION_STATUS_LABELS[p.status],
        p.checked_in_at ? "Ja" : "",
      ]
    })
    const csv = [header, ...rows].map((row) => row.map(cell).join(";")).join("\r\n")
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `teilnehmer-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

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
              <a href="/admin">Zum Admin-Login</a>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  if (accessError && participants.length === 0 && !loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center">
            <Shield className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            <h1 className="text-2xl font-bold mb-2">Kein Zugriff</h1>
            <p className="text-muted-foreground">{accessError}</p>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  const current = stageList[slide]

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main id="main" className="flex-1 pt-20">
        {/* Kopfbereich mit Zahlen */}
        <section className="px-6 pt-12 pb-8 bg-gradient-to-b from-secondary to-background">
          <div className="max-w-6xl mx-auto">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
              <div>
                <p className="text-sm font-medium tracking-wide uppercase text-primary mb-2">
                  Teilnehmer
                </p>
                <h1 className="text-3xl md:text-4xl font-bold text-foreground">
                  {event ? event.title : "Angemeldete Teilnehmer"}
                </h1>
                {event && (
                  <p className="text-muted-foreground mt-1 flex items-center gap-2">
                    <CalendarDays className="h-4 w-4" />
                    {formatDate(event.date)}
                  </p>
                )}
              </div>

              <Button size="lg" variant="outline" onClick={() => setAdding(true)} disabled={!formId} className="gap-2">
                <UserPlus className="h-5 w-5" />
                Teilnehmer anlegen
              </Button>
              <Button size="lg" onClick={startShow} disabled={total === 0} className="gap-2">
                <Presentation className="h-5 w-5" />
                Vollbild-Anzeige
              </Button>
            </div>

            {!loading && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: personsConfirmed > stats.confirmed ? "Anmeldungen · Personen" : "Angemeldet",
                    value: personsConfirmed > stats.confirmed ? `${stats.confirmed} · ${personsConfirmed}` : stats.confirmed,
                    accent: true,
                  },
                  { label: "Eingeladen", value: `${stats.qrShared}/${stats.total}` },
                  { label: "Eingecheckt", value: stats.checkedIn },
                  { label: stats.cancelled > 0 ? "Abgesagt" : "Warteliste", value: stats.cancelled > 0 ? stats.cancelled : stats.waitlist },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className={`rounded-xl border p-4 ${
                      stat.accent ? "bg-primary/5 border-primary/20" : "bg-background border-border"
                    }`}
                  >
                    <p
                      className={`text-3xl font-bold tabular-nums ${
                        stat.accent ? "text-primary" : "text-foreground"
                      }`}
                    >
                      {stat.value}
                    </p>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground mt-1">
                      {stat.label}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Suche und Filter */}
        <section className="px-6 pb-16">
          <div className="max-w-6xl mx-auto">
            <div className="flex flex-wrap items-center gap-3 mb-8">
              {forms.length > 1 && (
                <select
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {forms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title} ({f.submission_count})
                    </option>
                  ))}
                </select>
              )}

              <div className="relative flex-1 min-w-[220px]">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, Sportart, Verein …"
                  className="pl-9 h-10"
                />
              </div>

              <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
                {([
                  ["confirmed", "Angemeldet"],
                  ["cancelled", "Abgesagt"],
                  ["waitlist", "Warteliste"],
                  ["", "Alle"],
                ] as const).map(([value, label]) => (
                  <button
                    key={label}
                    onClick={() => setStatusFilter(value as "" | SubmissionStatus)}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                      statusFilter === value
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
                {([
                  ["", "Alle"],
                  ["invited", "Eingeladen"],
                  ["open", "Nicht eingeladen"],
                ] as const).map(([value, label]) => (
                  <button
                    key={label}
                    onClick={() => setInviteFilter(value)}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                      inviteFilter === value
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Auswahlfilter — nur Felder, die auch gefüllt sind */}
            <div className="flex flex-wrap items-center gap-2 mb-4">
              {FILTER_FIELDS.map((field) => {
                const options = filterOptions(participants, field.key)
                if (options.length < 2) return null
                return (
                  <select
                    key={field.key}
                    value={fieldFilters[field.key] || ""}
                    onChange={(e) =>
                      setFieldFilters((f) => ({ ...f, [field.key]: e.target.value }))
                    }
                    aria-label={field.label}
                    className={`h-9 max-w-[16rem] rounded-lg border px-2 text-sm ${
                      fieldFilters[field.key]
                        ? "border-primary bg-primary/5 text-foreground"
                        : "border-input bg-background text-muted-foreground"
                    }`}
                  >
                    <option value="">
                      {field.label} · {field.label_ar}
                    </option>
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {field.key === "qr_geteilt_von" ? kurzName(option.value) : option.value} (
                        {option.count})
                      </option>
                    ))}
                  </select>
                )
              })}

              {activeFilters > 0 && (
                <Button variant="ghost" size="sm" onClick={resetFilters} className="gap-1.5 h-9">
                  <FilterX className="h-4 w-4" />
                  Zurücksetzen
                </Button>
              )}
            </div>

            {/* Trefferzahl und Sammelaktion */}
            {!loading && (
              <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
                <div className="text-sm text-muted-foreground">
                  <p>
                    {visible.length === participants.length
                      ? `${participants.length} Teilnehmer`
                      : `${visible.length} von ${participants.length} Teilnehmern`}
                    {personsVisible > visible.length ? ` · ${personsVisible} Personen` : ""}
                  </p>
                  {einladerStand.length > 0 && (
                    <p className="mt-1">
                      Eingeladen von:{" "}
                      {einladerStand.map((e) => `${e.name} ${e.count}`).join(" · ")}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={sort}
                    onChange={(e) => chooseSort(e.target.value as ParticipantSort)}
                    aria-label="Sortierung"
                    className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                  >
                    {PARTICIPANT_SORTS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
                    {([
                      ["cards", "Kacheln"],
                      ["compact", "Kompakt"],
                      ["list", "Liste"],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        onClick={() => chooseView(value)}
                        className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                          view === value
                            ? "bg-background text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={exportCsv}
                    disabled={visible.length === 0}
                    className="gap-2 h-9"
                  >
                    <Download className="h-4 w-4" />
                    Liste exportieren
                  </Button>

                  <ParticipantBulkShare
                    entries={visible.map((p) => ({ id: p.id, card: cardOf(p) }))}
                    formId={formId}
                    onShared={markManyShared}
                  />
                </div>
              </div>
            )}

            {loading ? (
              <div className="flex justify-center py-24">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : visible.length === 0 ? (
              <div className="text-center py-24 bg-muted rounded-2xl">
                <Users className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <p className="text-muted-foreground">
                  {search ? "Niemand gefunden." : "Noch keine Anmeldungen."}
                </p>
              </div>
            ) : view === "list" ? (
              <div className="overflow-x-auto rounded-2xl border border-border bg-background">
                <table className="w-full text-sm">
                  <thead className="bg-muted text-muted-foreground text-xs uppercase tracking-wide">
                    <tr>
                      <th className="text-left font-medium px-4 py-3">Nr.</th>
                      <th className="text-left font-medium px-4 py-3">Name</th>
                      <th className="text-right font-medium px-4 py-3">Personen</th>
                      {highlights.slice(0, 3).map((f) => (
                        <th key={f.field_key} className="text-left font-medium px-4 py-3">
                          {f.label}
                        </th>
                      ))}
                      <th className="text-left font-medium px-4 py-3">Angemeldet am</th>
                      <th className="text-left font-medium px-4 py-3">Status</th>
                      <th className="text-left font-medium px-4 py-3">Einlass</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((p) => {
                      const nr = participantNumber(p)
                      const nrTo = participantNumberTo(p)
                      return (
                        <tr
                          key={p.id}
                          onClick={() => setDetailOf(p)}
                          className={`border-t border-border cursor-pointer ${
                            participantInvitation(p)
                              ? "bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/40"
                              : "hover:bg-muted/50"
                          }`}
                        >
                          <td
                            className={`px-4 py-2.5 font-bold tabular-nums whitespace-nowrap ${
                              participantInvitation(p) ? "text-violet-700 border-l-4 border-violet-600" : ""
                            }`}
                          >
                            {nr ? (nrTo ? `${nr}–${nrTo}` : nr) : "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-medium text-foreground">{participantName(fields, p)}</span>
                            {participantNameAr(p) && (
                              <span className="block text-xs text-muted-foreground" dir="rtl">
                                {participantNameAr(p)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">{participantPersons(p, fields)}</td>
                          {highlights.slice(0, 3).map((f) => (
                            <td key={f.field_key} className="px-4 py-2.5 text-muted-foreground max-w-[14rem] truncate">
                              {fieldValue(p, f.field_key) || "—"}
                            </td>
                          ))}
                          <td className="px-4 py-2.5 text-muted-foreground whitespace-nowrap">
                            {formatDate(p.created_at)}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-2">
                              <span className={`h-2 w-2 rounded-full ${STATUS_DOT[p.status]}`} />
                              {p.status === "confirmed" ? "Angemeldet" : p.status === "waitlist" ? "Warteliste" : "Abgesagt"}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {p.checked_in_at ? (
                              <span className="inline-flex items-center gap-1.5 text-primary font-medium">
                                <UserCheck className="h-4 w-4" />
                                {new Date(p.checked_in_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : view === "compact" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {visible.map((p) => {
                  const nr = participantNumber(p)
                  const nrTo = participantNumberTo(p)
                  const count = participantPersons(p, fields)
                  return (
                    <button
                      key={p.id}
                      onClick={() => setDetailOf(p)}
                      className={`flex items-center gap-2 text-left rounded-xl px-3 py-2.5 ${
                        participantInvitation(p)
                          ? "bg-violet-50 dark:bg-violet-950/40 border-2 border-violet-500"
                          : "bg-background border border-border hover:border-primary/40"
                      }`}
                    >
                      <span className={`h-2 w-2 rounded-full flex-shrink-0 ${STATUS_DOT[p.status]}`} />
                      {nr && (
                        <span className="text-xs font-bold tabular-nums text-muted-foreground flex-shrink-0">
                          #{nrTo ? `${nr}–${nrTo}` : nr}
                        </span>
                      )}
                      <span className="font-medium text-foreground truncate flex-1">{participantName(fields, p)}</span>
                      {count > 1 && (
                        <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full flex-shrink-0">
                          {count} P.
                        </span>
                      )}
                      {p.checked_in_at && <UserCheck className="h-4 w-4 text-primary flex-shrink-0" />}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {visible.map((p) => {
                  const name = participantName(fields, p)
                  const url = photoUrl(p)
                  const nr = participantNumber(p)
                  const nameAr = participantNameAr(p)
                  // Formularfelder und Angaben aus den Ehrungslisten in einer Reihe
                  const chips = [
                    ...highlights.map((f) => ({ key: f.field_key, value: fieldValue(p, f.field_key) })),
                    ...listValues(p).map((f) => ({ key: f.key, value: f.value })),
                  ]
                    .filter((c) => c.value)
                    .slice(0, 3)
                  return (
                    <div
                      key={p.id}
                      className={`group relative rounded-2xl overflow-hidden hover:shadow-lg transition-all ${
                        participantInvitation(p)
                          ? "bg-violet-50 dark:bg-violet-950/40 border-2 border-violet-500 hover:border-violet-600"
                          : "bg-background border border-border hover:border-primary/40"
                      }`}
                    >
                      {/* Teilen liegt neben der Kachel, nicht darin — ein Knopf
                          im Knopf waere ungueltiges HTML */}
                      <div className="absolute top-3 left-3 z-10">
                        <ParticipantShareButton
                          card={cardOf(p)}
                          submissionId={p.id}
                          formId={formId}
                          sharedAt={participantSharedAt(p)}
                          onShared={(at) => markShared(p.id, at)}
                        />
                      </div>

                      <button
                        onClick={() => setDetailOf(p)}
                        className="block w-full text-left"
                      >
                        <div className="aspect-[4/3] bg-muted relative overflow-hidden">
                          {url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={url}
                              alt=""
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <span className="text-4xl font-bold text-muted-foreground/40">
                                {participantInitials(name)}
                              </span>
                            </div>
                          )}
                          <div className="absolute top-3 right-3 flex gap-1.5">
                            {participantSharedAt(p) && (
                              <span
                                className="bg-green-600 text-white rounded-full p-1.5 shadow"
                                title={`Eingeladen am ${formatDate(participantSharedAt(p))}`}
                              >
                                <CheckCheck className="h-4 w-4" />
                              </span>
                            )}
                            {p.checked_in_at && (
                              <span className="bg-primary text-primary-foreground rounded-full p-1.5 shadow" title="Eingecheckt">
                                <UserCheck className="h-4 w-4" />
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-4">
                          <div className="flex items-center gap-2 mb-1">
                            <span className={`h-2 w-2 rounded-full flex-shrink-0 ${STATUS_DOT[p.status]}`} />
                            {nr && (
                              <span className="text-xs font-bold tabular-nums text-muted-foreground flex-shrink-0">
                                #{nr}
                                {participantNumberTo(p) && `–${participantNumberTo(p)}`}
                              </span>
                            )}
                            <h2 className="font-bold text-foreground truncate">{name}</h2>
                            {participantInvitation(p) && (
                              <span className="text-xs bg-violet-600 text-white font-medium px-2 py-0.5 rounded-full flex-shrink-0">
                                Einladung
                              </span>
                            )}
                            {participantPersons(p, fields) > 1 && (
                              <span className="text-xs bg-primary/10 text-primary font-medium px-2 py-0.5 rounded-full flex-shrink-0">
                                {participantPersons(p, fields)} Personen
                              </span>
                            )}
                          </div>
                          {nameAr && (
                            <p className="text-sm text-muted-foreground truncate" dir="rtl">
                              {nameAr}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {chips.map((chip) => (
                              <span
                                key={chip.key}
                                className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full truncate max-w-[12rem]"
                              >
                                {chip.value}
                              </span>
                            ))}
                          </div>

                          {participantSharedAt(p) && (
                            <p className="flex items-center gap-1.5 text-xs font-medium text-green-700 dark:text-green-500 mt-2">
                              <CheckCheck className="h-3.5 w-3.5 flex-shrink-0" />
                              {/* Datum vor dem arabischen Text: sonst tauscht
                                  die Bidi-Regel beide, weil die Ziffern zum
                                  arabischen Lauf gezogen werden */}
                              <span className="truncate">
                                Eingeladen · {formatDate(participantSharedAt(p))}
                                {participantSharedBy(p)
                                  ? ` · von ${kurzName(participantSharedBy(p))}`
                                  : ""} ·{" "}
                                تمت الدعوة
                              </span>
                            </p>
                          )}
                        </div>
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Teilnehmer von Hand anlegen */}
      {adding && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => !addBusy && setAdding(false)}
        >
          <form
            onSubmit={submitAdd}
            noValidate
            autoComplete="off"
            onClick={(e) => e.stopPropagation()}
            className="bg-background rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div>
              <h2 className="text-xl font-bold text-foreground">Teilnehmer anlegen</h2>
              <p className="text-sm text-muted-foreground mt-1">
                Für Gäste ohne Online-Anmeldung. Sie bekommen eine Nummer und einen QR-Code.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium" htmlFor="add-first">Vorname *</label>
                <Input
                  id="add-first"
                  autoFocus
                  value={addForm.firstName}
                  onChange={(e) => setAddForm((f) => ({ ...f, firstName: e.target.value }))}
                />
              </div>
              <div>
                <label className="text-sm font-medium" htmlFor="add-last">Nachname</label>
                <Input
                  id="add-last"
                  value={addForm.lastName}
                  onChange={(e) => setAddForm((f) => ({ ...f, lastName: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <label className="text-sm font-medium" htmlFor="add-persons">Anzahl Personen</label>
              <select
                id="add-persons"
                value={addForm.persons}
                onChange={(e) => setAddForm((f) => ({ ...f, persons: e.target.value }))}
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
              >
                {Array.from({ length: 20 }, (_, i) => String(i + 1)).map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-3 cursor-pointer rounded-xl border border-border p-3">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-primary"
                checked={addForm.free}
                onChange={(e) => setAddForm((f) => ({ ...f, free: e.target.checked }))}
              />
              <span className="text-sm">
                <span className="font-medium text-foreground">Sondereinladung – Eintritt frei</span>
                <span className="block text-muted-foreground">
                  Violette Karte mit Einladungsnummer (E-…), am Eingang wird nichts kassiert.
                </span>
                <span className="block text-muted-foreground mt-1">
                  Ohne Haken: normaler Teilnehmer mit grüner Karte, normaler Nummer und Eintritt am Eingang.
                </span>
              </span>
            </label>

            <div>
              <label className="text-sm font-medium" htmlFor="add-email">
                E-Mail <span className="font-normal text-muted-foreground">(freiwillig – kann leer bleiben)</span>
              </label>
              {/* Bewusst kein type="email": sonst sperrt der Browser das Anlegen,
                  sobald er hier von sich aus etwas eintraegt (z. B. den Anmeldenamen) */}
              <Input
                id="add-email"
                type="text"
                inputMode="email"
                name="einladung-email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                value={addForm.email}
                onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
              />
              <label className="flex items-center gap-2 text-sm mt-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={addForm.sendMail}
                  disabled={!addForm.email.trim()}
                  onChange={(e) => setAddForm((f) => ({ ...f, sendMail: e.target.checked }))}
                />
                Bestätigung mit QR-Code an diese Adresse senden
              </label>
            </div>

            {addError && <p className="text-sm text-destructive">{addError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAdding(false)} disabled={addBusy}>
                Abbrechen
              </Button>
              <Button type="submit" disabled={addBusy} className="gap-2">
                {addBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                Anlegen
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Detailansicht — hier stehen auch Kontaktdaten */}
      {detailOf && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setDetailOf(null)}
        >
          <div
            className="bg-background rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 p-6 pb-4">
              <div className="flex items-center gap-4 min-w-0">
                {photoUrl(detailOf) ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={photoUrl(detailOf)}
                    alt=""
                    className="h-16 w-16 rounded-full object-cover border border-border flex-shrink-0"
                  />
                ) : (
                  <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                    <span className="font-bold text-muted-foreground">
                      {participantInitials(participantName(fields, detailOf))}
                    </span>
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-xl font-bold truncate">
                    {participantNumber(detailOf) && (
                      <span className="text-muted-foreground tabular-nums">
                        #{participantNumber(detailOf)}{" "}
                      </span>
                    )}
                    {participantName(fields, detailOf)}
                  </h2>
                  {participantNameAr(detailOf) && (
                    <p className="font-bold truncate" dir="rtl">
                      {participantNameAr(detailOf)}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                    <span>
                      {SUBMISSION_STATUS_LABELS[detailOf.status]}
                      {detailOf.checked_in_at ? " · eingecheckt" : ""}
                    </span>
                    <ParticipantNameEdit
                      participant={detailOf}
                      formId={formId}
                      onSaved={ersetzeTeilnehmer}
                    />
                  </div>
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setDetailOf(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <dl className="px-6 flex flex-col gap-3">
              {[
                ...[...highlights, ...details]
                  .map((f) => ({ key: f.field_key, label: f.label, value: fieldValue(detailOf, f.field_key) }))
                  .filter((x) => x.value),
                ...listValues(detailOf).map((f) => ({
                  key: f.key,
                  label: `${f.label} · ${f.label_ar}`,
                  value: f.value,
                })),
              ].map((entry) => (
                <div key={entry.key} className="border-t border-border pt-3">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    {entry.label}
                  </dt>
                  <dd className="text-foreground whitespace-pre-line break-words mt-0.5">
                    {entry.value}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Absage. Die Nummer bleibt stehen, damit gedruckte Ausweise und
                die Reihenfolge auf der Bühne gültig bleiben. */}
            <div className="px-6 pt-4">
              {detailOf.status === "cancelled" ? (
                <div className="border-t border-border pt-4 flex flex-wrap items-center gap-3">
                  <p className="text-sm text-muted-foreground flex-1 min-w-[12rem]">
                    Hat abgesagt · اعتذر عن الحضور — bleibt mit Nummer{" "}
                    {participantNumber(detailOf) || "—"} in der Liste.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={statusBusy === detailOf.id}
                    onClick={() => setParticipantStatus(detailOf, "confirmed")}
                    className="gap-2"
                  >
                    {statusBusy === detailOf.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <UserCheck className="h-4 w-4" />
                    )}
                    Wieder anmelden
                  </Button>
                </div>
              ) : (
                <div className="border-t border-border pt-4 flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={statusBusy === detailOf.id}
                    onClick={() => setParticipantStatus(detailOf, "cancelled")}
                    className="gap-2 text-destructive hover:text-destructive"
                  >
                    {statusBusy === detailOf.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CalendarX className="h-4 w-4" />
                    )}
                    Hat abgesagt
                  </Button>
                </div>
              )}
            </div>

            {/* Ausweis als Bild — zum Weiterschicken an die Person selbst */}
            <div className="px-6 pb-6 pt-4">
              <ParticipantQrShare
                submissionId={detailOf.id}
                formId={formId}
                sharedAt={participantSharedAt(detailOf)}
                sharedBy={participantSharedBy(detailOf)}
                onShared={(at) => markShared(detailOf.id, at)}
                {...cardOf(detailOf)}
              />
            </div>
          </div>
        </div>
      )}

      {/*
        Vollbild-Anzeige fuer den Beamer, in Ebenen aufgebaut:
        1. das eigene Foto stark unscharf als Farbgrund
        2. Verlaeufe darueber, damit Text auf jedem Bild lesbar bleibt
        3. Vereinsgruen als Lichtschimmer
        4. Inhalt (Foto, Name, Kurzangaben)
        5. Rahmen: Logo, Veranstaltung, Fortschritt, Steuerung
        Kontaktdaten und Anschrift erscheinen hier bewusst nie.
      */}
      <div
        ref={stageRef}
        className={`${showing ? "fixed inset-0 z-[60]" : "hidden"} overflow-hidden bg-neutral-950 text-white`}
      >
        {showing && current && (
          <>
            {/* Ebene 1 — Farbgrund aus dem Foto der Person */}
            {photoUrl(current) && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                key={`bg-${current.id}`}
                src={photoUrl(current)}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 h-full w-full object-cover scale-125 blur-3xl opacity-35"
              />
            )}

            {/* Ebene 2 — Verlaeufe fuer Lesbarkeit */}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(10,10,10,.75)_70%,rgba(10,10,10,.95)_100%)]"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-b from-neutral-950/85 via-transparent to-neutral-950/95"
            />

            {/* Ebene 3 — Vereinsgruen als Lichtschimmer */}
            <div
              aria-hidden="true"
              className="absolute -top-1/4 left-1/2 -translate-x-1/2 h-[70vh] w-[70vh] rounded-full bg-primary/20 blur-[120px] animate-glow-pulse"
            />

            {/* Ebene 5a — Kopfzeile mit Logo */}
            <div className="absolute top-0 inset-x-0 flex items-center justify-between gap-6 px-10 py-7">
              <div className="flex items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/logo.png"
                  alt=""
                  className="h-14 w-14 rounded-full object-cover ring-1 ring-white/20 shadow-lg"
                />
                <div className="leading-tight">
                  <p className="font-semibold text-lg">Syrische Gemeinschaft</p>
                  <p className="text-white/50 text-sm">im Saarland · تجمع السوريين في زارلاند</p>
                </div>
              </div>

              {event && (
                <div className="text-right leading-tight hidden sm:block">
                  <p className="font-semibold text-lg max-w-[28rem] truncate">{event.title}</p>
                  <p className="text-white/50 text-sm">{formatDate(event.date)}</p>
                </div>
              )}
            </div>

            {/* Ebene 4 — die Person */}
            <div className="relative h-full flex flex-col items-center justify-center px-8 text-center">
              <div key={current.id} className="animate-stage-photo-in relative mb-10">
                <div
                  aria-hidden="true"
                  className="absolute -inset-6 rounded-full bg-primary/25 blur-2xl"
                />
                {photoUrl(current) ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={photoUrl(current)}
                    alt=""
                    className="relative h-[36vh] w-[36vh] rounded-full object-cover ring-4 ring-white/25 shadow-2xl"
                  />
                ) : (
                  <div className="relative h-[36vh] w-[36vh] rounded-full bg-white/10 ring-4 ring-white/15 flex items-center justify-center">
                    <span className="text-7xl font-bold text-white/50">
                      {participantInitials(participantName(fields, current))}
                    </span>
                  </div>
                )}
              </div>

              <div key={`text-${current.id}`} className="animate-stage-in">
                {participantNameAr(current) && (
                  <h2
                    className="text-5xl md:text-6xl font-bold tracking-tight text-balance drop-shadow-lg mb-3"
                    dir="rtl"
                  >
                    {participantNameAr(current)}
                  </h2>
                )}
                <h2 className="text-5xl md:text-6xl font-bold tracking-tight text-balance drop-shadow-lg">
                  {participantName(fields, current)}
                </h2>

                <div className="flex flex-wrap justify-center gap-3 mt-7">
                  {[
                    ...highlights.map((f) => ({
                      key: f.field_key,
                      value: fieldValue(current, f.field_key),
                    })),
                    ...listValues(current).map((f) => ({ key: f.key, value: f.value })),
                  ]
                    .filter((chip) => chip.value)
                    .slice(0, 3)
                    .map((chip) => (
                      <span
                        key={chip.key}
                        className="text-xl md:text-2xl text-white/85 bg-white/10 backdrop-blur-sm border border-white/15 rounded-full px-6 py-2"
                      >
                        {chip.value}
                      </span>
                    ))}
                </div>
              </div>
            </div>

            {/* Ebene 5b — Fortschritt und Steuerung */}
            <div className="absolute bottom-0 inset-x-0 px-10 pb-8 flex items-center justify-between gap-6">
              <span className="text-white/60 tabular-nums text-lg font-medium">
                {slide + 1} / {total}
              </span>

              <div className="flex-1 h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-500"
                  style={{ width: `${((slide + 1) / total) * 100}%` }}
                />
              </div>

              {/* Verschwindet nach kurzer Ruhe, damit das Bild frei bleibt */}
              <div
                className={`flex items-center gap-1 bg-white/10 backdrop-blur-sm rounded-full p-1 transition-opacity duration-500 ${
                  controlsVisible ? "opacity-100" : "opacity-0"
                }`}
              >
                <button
                  onClick={() => setSlide((i) => (i - 1 + total) % total)}
                  className="p-2.5 rounded-full hover:bg-white/15 transition-colors"
                  aria-label="Zurück"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  onClick={() => setPlaying((prev) => !prev)}
                  className="p-2.5 rounded-full hover:bg-white/15 transition-colors"
                  aria-label={playing ? "Pause" : "Weiter"}
                >
                  {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                </button>
                <button
                  onClick={() => setSlide((i) => (i + 1) % total)}
                  className="p-2.5 rounded-full hover:bg-white/15 transition-colors"
                  aria-label="Weiter"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
                <button
                  onClick={stopShow}
                  className="p-2.5 rounded-full hover:bg-white/15 transition-colors"
                  aria-label="Beenden"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <Footer />
    </div>
  )
}
