"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { ArrowLeft, DatabaseBackup, Download, Loader2, Shield, TriangleAlert } from "lucide-react"
import { ZipStore } from "@/lib/zip-store"
import type { BackupData } from "@/lib/backup"
import { BackupRestore } from "@/components/backup-restore"

const formatBytes = (bytes: number) =>
  bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 1))

interface Result {
  filename: string
  rows: number
  tables: number
  files: number
  size: number
  failed: string[]
}

// Vollsicherung als ZIP auf das eigene Geraet laden. Aufbau wie bei
// scripts/backup-all.mjs: entpacken und mit scripts/restore-all.mjs zurueckspielen.
export default function AdminBackupPage() {
  const [checking, setChecking] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)

  const [password, setPassword] = useState("")
  const [withFiles, setWithFiles] = useState(true)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState("")
  const [error, setError] = useState("")
  const [result, setResult] = useState<Result | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/auth/check")
      .then(async (res) => {
        if (!res.ok) return
        const data = await res.json()
        if (active) setIsAdmin(data.user?.role === "admin")
      })
      .catch(() => {})
      .finally(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleBackup = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setResult(null)
    setRunning(true)

    try {
      setProgress("Datenbank wird gelesen …")
      const res = await fetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || "Die Sicherung konnte nicht erstellt werden.")
        return
      }
      const backup = (await res.json()) as BackupData
      setPassword("")

      const zip = new ZipStore()
      zip.add("datenbank.json", json({ erstellt_am: backup.erstellt_am, tabellen: backup.tabellen }))

      const saved: BackupData["dateien"] = []
      const failed: string[] = []
      if (withFiles) {
        for (let i = 0; i < backup.dateien.length; i++) {
          const file = backup.dateien[i]
          setProgress(`Datei ${i + 1} von ${backup.dateien.length} wird geladen (${formatBytes(zip.size)}) …`)
          try {
            const fileRes = await fetch(file.url, { cache: "no-store" })
            if (!fileRes.ok) throw new Error(String(fileRes.status))
            zip.add(`dateien/${file.bucket}/${file.path}`, new Uint8Array(await fileRes.arrayBuffer()))
            saved.push(file)
          } catch (fileError) {
            if (fileError instanceof Error && fileError.message === "ZIP_TOO_LARGE") {
              setError(
                "Die Dateien sind zusammen größer als 4 GB und passen nicht in eine ZIP-Datei. " +
                  "Bitte ohne Dateien sichern und die Dateien mit „npm run backup“ am Rechner sichern.",
              )
              return
            }
            failed.push(`${file.bucket}/${file.path}`)
          }
        }
        // Nur was wirklich im Archiv liegt, steht in der Dateiliste
        zip.add(
          "dateien.json",
          json({
            erstellt_am: backup.erstellt_am,
            buckets: backup.buckets,
            dateien: saved.map(({ bucket, path, size, type }) => ({ bucket, path, size, type })),
          }),
        )
      }

      setProgress("ZIP-Datei wird erstellt …")
      const blob = zip.finish()
      const d = new Date()
      const pad = (n: number) => String(n).padStart(2, "0")
      const filename =
        `sygs-sicherung-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
        `_${pad(d.getHours())}${pad(d.getMinutes())}.zip`

      const link = document.createElement("a")
      link.href = URL.createObjectURL(blob)
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)

      const tables = Object.values(backup.tabellen)
      setResult({
        filename,
        tables: tables.length,
        rows: tables.reduce((sum, t) => sum + t.zeilen.length, 0),
        files: saved.length,
        size: blob.size,
        failed,
      })
    } catch {
      setError("Verbindungsfehler. Bitte erneut versuchen.")
    } finally {
      setRunning(false)
      setProgress("")
    }
  }

  if (checking || !isAdmin) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          {checking ? (
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          ) : (
            <div className="text-center">
              <Shield className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
              <h1 className="text-2xl font-bold mb-2">Kein Zugriff</h1>
              <p className="text-muted-foreground mb-4">Die Datensicherung ist Administratoren vorbehalten.</p>
              <Button asChild variant="outline">
                <Link href="/admin">Zum Admin-Bereich</Link>
              </Button>
            </div>
          )}
        </main>
        <Footer />
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main id="main" className="flex-1 pt-20">
        <section className="py-16 px-6 bg-secondary">
          <div className="max-w-4xl mx-auto text-center">
            <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">Datensicherung</h1>
            <p className="text-xl text-muted-foreground">
              Alle Daten der Seite als ZIP-Datei herunterladen und bei Bedarf zurückspielen
            </p>
          </div>
        </section>

        <section className="py-12 px-6 bg-background">
          <div className="max-w-xl mx-auto space-y-6">
            <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              Admin-Bereich
            </Link>

            <form onSubmit={handleBackup} className="bg-muted p-6 rounded-xl space-y-5">
              <div className="flex items-center gap-3">
                <DatabaseBackup className="h-8 w-8 text-primary shrink-0" />
                <p className="text-sm text-muted-foreground">
                  Die Sicherung enthält alle Tabellen der Datenbank (Benutzer, Veranstaltungen, Anmeldungen,
                  Mitgliedsanträge, Tickets, Wahlen …) und auf Wunsch alle Bilder, Videos und Fotos.
                </p>
              </div>

              <div className="flex items-start gap-3">
                <Checkbox
                  id="withFiles"
                  checked={withFiles}
                  onCheckedChange={(value) => setWithFiles(value === true)}
                  disabled={running}
                  className="mt-0.5"
                />
                <div>
                  <Label htmlFor="withFiles">Bilder, Videos und Fotos mitsichern</Label>
                  <p className="text-xs text-muted-foreground mt-1">
                    Dauert länger und ergibt eine große Datei (mehrere hundert MB). Am besten am Rechner im WLAN.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="backupPw">Ihr Passwort zur Bestätigung</Label>
                <Input
                  id="backupPw"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={running}
                />
              </div>

              <Button type="submit" disabled={running} className="w-full gap-2">
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                {running ? "Sicherung läuft …" : "Sicherung herunterladen"}
              </Button>

              <div aria-live="polite" className="text-sm text-center">
                {running && progress && <p className="text-muted-foreground">{progress}</p>}
                {running && <p className="text-xs text-muted-foreground mt-1">Bitte diese Seite geöffnet lassen.</p>}
                {error && <p className="text-destructive">{error}</p>}
                {result && (
                  <div className="space-y-1">
                    <p className="text-green-700 font-medium">
                      Gesichert: {result.tables} Tabellen, {result.rows} Zeilen
                      {withFiles ? `, ${result.files} Dateien` : ""} ({formatBytes(result.size)})
                    </p>
                    <p className="text-muted-foreground" dir="ltr">{result.filename}</p>
                    {result.failed.length > 0 && (
                      <p className="text-destructive">
                        {result.failed.length} Dateien konnten nicht geladen werden und fehlen in der Sicherung:{" "}
                        <span dir="ltr">{result.failed.slice(0, 5).join(", ")}{result.failed.length > 5 ? " …" : ""}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            </form>

            <BackupRestore />

            <div className="border border-orange-200 bg-orange-50 text-orange-900 p-4 rounded-xl text-sm flex gap-3">
              <TriangleAlert className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p>
                  Die Datei enthält personenbezogene Daten aller Mitglieder und Teilnehmer. Bewahren Sie sie
                  nur an einem geschützten Ort auf und geben Sie sie nicht weiter.
                </p>
                <p>
                  <strong>Cloud:</strong> Speichern Sie die ZIP-Datei in einem Ordner, der mit Ihrer Cloud
                  abgeglichen wird (z.&nbsp;B. OneDrive, Google Drive, iCloud) — dann liegt automatisch eine
                  Kopie außerhalb Ihres Geräts.
                </p>
                <p>
                  <strong>Nach einem Angriff:</strong> Zuerst die Zugänge tauschen (Supabase-Schlüssel,{" "}
                  <span dir="ltr">JWT_SECRET</span>, Passwörter der Admins), erst dann zurückspielen. Was nach der
                  Sicherung neu dazukam, wird beim Zurückspielen nicht gelöscht.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
