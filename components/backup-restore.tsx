"use client"

import React, { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { History, Loader2, Search, TriangleAlert } from "lucide-react"
import { readZip, type ZipEntry } from "@/lib/zip-read"

// Sicherung aus /admin/sicherung zurueckspielen. Ablauf wie beim Skript
// scripts/restore-all.mjs: erst ein Probelauf, der nur zeigt, was geschrieben
// wuerde — danach, nach ausdruecklicher Bestaetigung, das Schreiben.

type Row = Record<string, unknown>

interface TablePlan {
  name: string
  rows: Row[]
  // null = nicht feststellbar (Tabelle ohne einfachen Primaerschluessel)
  missing: Row[] | null
  problem?: string
}

interface FilePlan {
  bucket: string
  path: string
  size: number | null
  type: string
  entry: ZipEntry
}

interface Plan {
  createdAt: string
  tables: TablePlan[]
  hasFiles: boolean
  filesTotal: number
  filesMissing: FilePlan[]
  filesChanged: FilePlan[]
  filesNotInZip: number
}

const KEY_BATCH = 500
const ROW_BATCH = 200
// Eine Anfrage an den Server darf nur wenige MB gross sein
const MAX_REQUEST_BYTES = 1_500_000
const MAX_PASSES = 6
const CONFIRM_WORD = "ÜBERSCHREIBEN"

class RestoreError extends Error {}

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new RestoreError(data.error || `Serverfehler (${res.status})`)
  return data
}

// Zeilen so buendeln, dass keine Anfrage zu gross wird
function batches(rows: Row[]): Row[][] {
  const out: Row[][] = []
  let current: Row[] = []
  let bytes = 0
  for (const row of rows) {
    const size = JSON.stringify(row).length * 2
    if (current.length && (current.length >= ROW_BATCH || bytes + size > MAX_REQUEST_BYTES)) {
      out.push(current)
      current = []
      bytes = 0
    }
    current.push(row)
    bytes += size
  }
  if (current.length) out.push(current)
  return out
}

export function BackupRestore() {
  const fileInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [password, setPassword] = useState("")
  const [token, setToken] = useState("")
  const [plan, setPlan] = useState<Plan | null>(null)

  const [overwrite, setOverwrite] = useState(false)
  const [withFiles, setWithFiles] = useState(true)
  const [confirmText, setConfirmText] = useState("")

  const [busy, setBusy] = useState<"" | "check" | "apply">("")
  const [progress, setProgress] = useState("")
  const [error, setError] = useState("")
  const [report, setReport] = useState<{ rows: number; files: number; problems: string[] } | null>(null)

  const reset = () => {
    setPlan(null)
    setToken("")
    setReport(null)
    setError("")
    setConfirmText("")
    setOverwrite(false)
  }

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return
    reset()
    setBusy("check")
    try {
      setProgress("ZIP-Datei wird gelesen …")
      let entries: ZipEntry[]
      try {
        entries = await readZip(file)
      } catch {
        throw new RestoreError("Die Datei ist keine lesbare ZIP-Sicherung.")
      }
      // Auch wenn die Sicherung beim Neu-Packen in einen Unterordner gerutscht ist
      const dbEntry = entries.find((entry) => entry.name === "datenbank.json" || entry.name.endsWith("/datenbank.json"))
      if (!dbEntry) throw new RestoreError("In der ZIP-Datei fehlt datenbank.json — das ist keine Sicherung dieser Seite.")
      const prefix = dbEntry.name.slice(0, dbEntry.name.length - "datenbank.json".length)
      const byName = new Map(entries.map((entry) => [entry.name, entry]))

      let database: { erstellt_am?: string; tabellen?: Record<string, { zeilen?: unknown }> }
      try {
        database = JSON.parse(await (await dbEntry.read()).text())
      } catch {
        throw new RestoreError("datenbank.json ist beschädigt.")
      }
      if (!database.tabellen || typeof database.tabellen !== "object") {
        throw new RestoreError("datenbank.json hat nicht das erwartete Format.")
      }

      setProgress("Passwort wird geprüft …")
      const started = await call({ action: "start", password })
      const newToken: string = started.token
      setPassword("")

      const tables: TablePlan[] = []
      for (const [name, content] of Object.entries(database.tabellen)) {
        const rows = (Array.isArray(content?.zeilen) ? content.zeilen : []) as Row[]
        setProgress(`Tabelle ${name} wird verglichen …`)
        const table: TablePlan = { name, rows, missing: null }
        try {
          // Der Server kennt den Primaerschluessel; hier wird "id" angenommen
          // und nur fuer die Vorschau verwendet.
          const hasId = rows.every((row) => typeof row.id === "string" || typeof row.id === "number")
          if (rows.length === 0) table.missing = []
          else if (hasId) {
            const present = new Set<unknown>()
            let known = true
            for (let i = 0; i < rows.length; i += KEY_BATCH) {
              const data = await call({
                action: "existing",
                token: newToken,
                table: name,
                keys: rows.slice(i, i + KEY_BATCH).map((row) => row.id),
              })
              if (!Array.isArray(data.existing)) {
                known = false
                break
              }
              data.existing.forEach((key: unknown) => present.add(key))
            }
            if (known) table.missing = rows.filter((row) => !present.has(row.id))
          }
        } catch (tableError) {
          table.problem = tableError instanceof Error ? tableError.message : "Fehler"
        }
        tables.push(table)
      }

      const next: Plan = {
        createdAt: database.erstellt_am || "",
        tables,
        hasFiles: false,
        filesTotal: 0,
        filesMissing: [],
        filesChanged: [],
        filesNotInZip: 0,
      }

      const listEntry = byName.get(`${prefix}dateien.json`)
      if (listEntry) {
        setProgress("Dateien werden verglichen …")
        const list = JSON.parse(await (await listEntry.read()).text()) as {
          dateien?: { bucket: string; path: string; size: number | null; type?: string }[]
        }
        const current = await call({ action: "files", token: newToken })
        const now = new Map<string, number | null>(
          (current.files as { bucket: string; path: string; size: number | null }[]).map((f) => [`${f.bucket}/${f.path}`, f.size]),
        )
        next.hasFiles = true
        for (const item of list.dateien || []) {
          next.filesTotal += 1
          const key = `${item.bucket}/${item.path}`
          const exists = now.has(key)
          const changed = exists && item.size !== null && now.get(key) !== item.size
          if (exists && !changed) continue
          const entry = byName.get(`${prefix}dateien/${key}`)
          if (!entry) {
            next.filesNotInZip += 1
            continue
          }
          const filePlan = { ...item, type: item.type || "application/octet-stream", entry }
          if (exists) next.filesChanged.push(filePlan)
          else next.filesMissing.push(filePlan)
        }
      }

      setToken(newToken)
      setPlan(next)
    } catch (checkError) {
      setError(checkError instanceof RestoreError ? checkError.message : "Verbindungsfehler. Bitte erneut versuchen.")
    } finally {
      setBusy("")
      setProgress("")
    }
  }

  const handleApply = async () => {
    if (!plan) return
    const question = overwrite
      ? "Wirklich zurückspielen und vorhandene Daten ÜBERSCHREIBEN? Alle Änderungen seit der Sicherung gehen verloren."
      : "Fehlende Daten jetzt aus der Sicherung anlegen?"
    if (!window.confirm(question)) return

    setError("")
    setReport(null)
    setBusy("apply")
    const problems: string[] = []
    let writtenRows = 0
    let writtenFiles = 0
    try {
      // Die Reihenfolge der Tabellen ergibt sich von selbst: Was wegen eines
      // Verweises noch nicht geht, wird im naechsten Durchgang erneut versucht.
      let pending = plan.tables
        .filter((table) => !table.problem)
        .map((table) => ({ name: table.name, rows: overwrite || table.missing === null ? table.rows : table.missing, lastError: "" }))
        .filter((table) => table.rows.length > 0)
      const total = pending.reduce((sum, table) => sum + table.rows.length, 0)

      for (let pass = 1; pending.length && pass <= MAX_PASSES; pass++) {
        const next: typeof pending = []
        for (const table of pending) {
          const rejected: Row[] = []
          let lastError = ""
          for (const batch of batches(table.rows)) {
            setProgress(`Tabelle ${table.name} wird geschrieben (Durchgang ${pass}) …`)
            const data = await call({ action: "write", token, table: table.name, rows: batch, overwrite })
            const failed = new Set<number>(data.rejected || [])
            batch.forEach((row, index) => {
              if (failed.has(index)) rejected.push(row)
            })
            if (data.lastError) lastError = data.lastError
          }
          if (rejected.length) next.push({ name: table.name, rows: rejected, lastError })
        }
        const before = pending.reduce((sum, table) => sum + table.rows.length, 0)
        const after = next.reduce((sum, table) => sum + table.rows.length, 0)
        pending = next
        if (after === before) break // kein Fortschritt mehr
      }
      const notWritten = pending.reduce((sum, table) => sum + table.rows.length, 0)
      writtenRows = total - notWritten
      for (const table of pending) {
        problems.push(`${table.name}: ${table.rows.length} Zeilen nicht geschrieben (${table.lastError})`)
      }

      if (withFiles && plan.hasFiles) {
        const uploads = overwrite ? [...plan.filesMissing, ...plan.filesChanged] : plan.filesMissing
        for (let i = 0; i < uploads.length; i++) {
          const item = uploads[i]
          setProgress(`Datei ${i + 1} von ${uploads.length} wird hochgeladen …`)
          try {
            const { signedUrl } = await call({ action: "fileUrl", token, bucket: item.bucket, path: item.path, overwrite })
            const res = await fetch(signedUrl, {
              method: "PUT",
              headers: {
                "Content-Type": item.type,
                "Cache-Control": "max-age=31536000",
                ...(overwrite ? { "x-upsert": "true" } : {}),
              },
              body: await item.entry.read(),
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            writtenFiles += 1
          } catch (fileError) {
            problems.push(`Datei ${item.bucket}/${item.path}: ${fileError instanceof Error ? fileError.message : "Fehler"}`)
          }
        }
      }

      setReport({ rows: writtenRows, files: writtenFiles, problems })
      // Der Vergleich ist jetzt veraltet — fuer einen weiteren Lauf neu pruefen
      setPlan(null)
      setToken("")
      setConfirmText("")
    } catch (applyError) {
      setError(
        (applyError instanceof RestoreError ? applyError.message : "Verbindungsfehler.") +
          " Der Vorgang wurde abgebrochen — bitte erneut prüfen und wiederholen; bereits Geschriebenes bleibt erhalten.",
      )
    } finally {
      setBusy("")
      setProgress("")
    }
  }

  const rowsToWrite = plan
    ? plan.tables.reduce(
        (sum, table) => sum + (table.problem ? 0 : overwrite || table.missing === null ? table.rows.length : table.missing.length),
        0,
      )
    : 0
  const filesToWrite = plan && withFiles ? plan.filesMissing.length + (overwrite ? plan.filesChanged.length : 0) : 0
  const nothingToDo = rowsToWrite === 0 && filesToWrite === 0

  return (
    <div className="bg-muted p-6 rounded-xl space-y-5">
      <div className="flex items-center gap-3">
        <History className="h-8 w-8 text-primary shrink-0" />
        <div>
          <h2 className="text-lg font-bold">Sicherung zurückspielen</h2>
          <p className="text-sm text-muted-foreground">
            ZIP-Datei von dieser Seite auswählen. Zuerst wird nur geprüft und angezeigt, was fehlt — geschrieben
            wird erst nach Ihrer Bestätigung.
          </p>
        </div>
      </div>

      <form onSubmit={handleCheck} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="restoreFile">Sicherung (ZIP-Datei)</Label>
          <Input
            id="restoreFile"
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            disabled={busy !== ""}
            onChange={(e) => {
              setFile(e.target.files?.[0] || null)
              reset()
            }}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="restorePw">Ihr Passwort zur Bestätigung</Label>
          <Input
            id="restorePw"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy !== ""}
            required
          />
        </div>
        <Button type="submit" variant="outline" disabled={busy !== "" || !file} className="w-full gap-2">
          {busy === "check" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          {busy === "check" ? "Wird geprüft …" : "Prüfen (schreibt nichts)"}
        </Button>
      </form>

      {plan && (
        <div className="space-y-4 border-t border-border pt-5">
          <p className="text-sm">
            Sicherung vom{" "}
            <strong>{plan.createdAt ? new Date(plan.createdAt).toLocaleString("de-DE") : "unbekannt"}</strong>
          </p>

          <div className="overflow-x-auto bg-background rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-start">
                  <th className="p-2 text-start font-medium">Tabelle</th>
                  <th className="p-2 text-end font-medium">in der Sicherung</th>
                  <th className="p-2 text-end font-medium">fehlen jetzt</th>
                </tr>
              </thead>
              <tbody>
                {plan.tables.map((table) => (
                  <tr key={table.name} className="border-b last:border-0">
                    <td className="p-2" dir="ltr">{table.name}</td>
                    <td className="p-2 text-end">{table.rows.length}</td>
                    <td className={`p-2 text-end ${table.problem ? "text-destructive" : table.missing?.length ? "font-bold text-orange-700" : ""}`}>
                      {table.problem ? table.problem : table.missing === null ? "?" : table.missing.length}
                    </td>
                  </tr>
                ))}
                {plan.hasFiles && (
                  <tr className="border-t-2">
                    <td className="p-2">Dateien (Bilder, Videos)</td>
                    <td className="p-2 text-end">{plan.filesTotal}</td>
                    <td className={`p-2 text-end ${plan.filesMissing.length ? "font-bold text-orange-700" : ""}`}>
                      {plan.filesMissing.length}
                      {plan.filesChanged.length > 0 && ` (+ ${plan.filesChanged.length} geändert)`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!plan.hasFiles && (
            <p className="text-xs text-muted-foreground">Diese Sicherung wurde ohne Bilder und Videos erstellt.</p>
          )}
          {plan.filesNotInZip > 0 && (
            <p className="text-xs text-destructive">
              {plan.filesNotInZip} fehlende Dateien sind in dieser ZIP-Datei nicht enthalten und können nicht zurückgespielt werden.
            </p>
          )}

          {plan.hasFiles && (
            <div className="flex items-center gap-3">
              <Checkbox id="restoreFiles" checked={withFiles} onCheckedChange={(v) => setWithFiles(v === true)} disabled={busy !== ""} />
              <Label htmlFor="restoreFiles">Bilder und Videos mit zurückspielen</Label>
            </div>
          )}

          <div className="flex items-start gap-3">
            <Checkbox
              id="restoreOverwrite"
              checked={overwrite}
              onCheckedChange={(v) => {
                setOverwrite(v === true)
                setConfirmText("")
              }}
              disabled={busy !== ""}
              className="mt-0.5"
            />
            <div>
              <Label htmlFor="restoreOverwrite">Auch vorhandene Daten überschreiben</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Ohne Häkchen wird nur angelegt, was fehlt (nach einer Löschung). Mit Häkchen wird alles auf den
                Stand der Sicherung zurückgesetzt (nach einer Manipulation).
              </p>
            </div>
          </div>

          {overwrite && (
            <div className="border border-destructive/40 bg-destructive/5 p-4 rounded-lg text-sm space-y-3">
              <div className="flex gap-2">
                <TriangleAlert className="h-5 w-5 text-destructive shrink-0" />
                <p>
                  Alle Änderungen seit der Sicherung gehen verloren — auch neue Anmeldungen, Einlass-Scans und
                  geänderte <strong>Passwörter</strong> (es gelten wieder die Passwörter vom Tag der Sicherung).
                  Laden Sie vorher oben eine aktuelle Sicherung herunter.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="restoreConfirm">
                  Zur Bestätigung <span dir="ltr">{CONFIRM_WORD}</span> eintippen
                </Label>
                <Input id="restoreConfirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
              </div>
            </div>
          )}

          <Button
            type="button"
            onClick={handleApply}
            variant={overwrite ? "destructive" : "default"}
            disabled={busy !== "" || nothingToDo || (overwrite && confirmText.trim() !== CONFIRM_WORD)}
            className="w-full gap-2"
          >
            {busy === "apply" ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
            {busy === "apply"
              ? "Wird zurückgespielt …"
              : nothingToDo
                ? "Nichts zurückzuspielen — es fehlt nichts"
                : `Zurückspielen: ${rowsToWrite} Zeilen, ${filesToWrite} Dateien`}
          </Button>
        </div>
      )}

      <div aria-live="polite" className="text-sm text-center">
        {busy !== "" && progress && <p className="text-muted-foreground">{progress}</p>}
        {busy === "apply" && <p className="text-xs text-muted-foreground mt-1">Bitte diese Seite geöffnet lassen.</p>}
        {error && <p className="text-destructive">{error}</p>}
        {report && (
          <div className="space-y-1">
            <p className={report.problems.length ? "text-orange-700 font-medium" : "text-green-700 font-medium"}>
              Zurückgespielt: {report.rows} Zeilen, {report.files} Dateien
              {report.problems.length > 0 && ` — ${report.problems.length} Probleme`}
            </p>
            {report.problems.slice(0, 8).map((problem) => (
              <p key={problem} className="text-destructive text-xs" dir="ltr">{problem}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
