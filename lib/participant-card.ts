// Teilnehmerausweis als Bild — Nummer, Namen und QR-Code auf einer Karte.
//
// Gezeichnet wird auf ein Canvas im Browser, weil der Browser arabische
// Schrift richtig setzt; serverseitige Bildgeneratoren tun sich damit schwer.
// Deshalb laeuft dieses Modul nur im Browser.

import QRCode from "qrcode"

const WIDTH = 1080
const HEIGHT = 1350
const GREEN = "#006911" // entspricht --primary aus globals.css
const GREEN_DARK = "#005400"
const INK = "#171717"
const MUTED = "#6b6b6b"
// Sondereinladungen des Vereins: Violett statt Gruen
const VIOLET = "#6d28d9"
const VIOLET_DARK = "#4c1d95"

export interface CardData {
  /** Inhalt des QR-Codes — die Adresse der Einlasskontrolle */
  url: string
  nr: string
  name: string
  nameAr: string
  /** Sportart, Ehrung und Aehnliches, wird als eine Zeile gesetzt */
  meta: string[]
  eventTitle: string
  eventTitleAr: string
  eventDate: string
  /** Uhrzeit der Veranstaltung, freier Text ("17:00 Uhr") */
  eventTime?: string
  /** Adresse der Veranstaltung — steht mit Datum und Zeit unter dem QR-Code */
  venue?: string
  /** Sondereinladung: eigene Farbe, "Einladungsnummer" ueber dem Code */
  invitation?: boolean
  /** Fuer wie viele Personen der Code gilt — steht unter dem QR-Code */
  persons?: number
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r)
  } else {
    ctx.rect(x, y, w, h)
  }
}

// Schriftgroesse so weit verkleinern, bis der Text in die Breite passt —
// arabische Namen sind oft deutlich laenger als die lateinische Fassung
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  weight: number,
): number {
  let size = startSize
  for (;;) {
    ctx.font = `${weight} ${size}px Outfit, system-ui, sans-serif`
    if (ctx.measureText(text).width <= maxWidth || size <= 18) return size
    size -= 2
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

export async function drawCard(canvas: HTMLCanvasElement, data: CardData) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  // Mit Adresse wird die Karte laenger: Der Fussbalken traegt dann zwei
  // Zeilen (Datum · Uhrzeit und Adresse) statt nur das Datum
  const when = [data.eventDate, data.eventTime].filter(Boolean).join("  ·  ")
  const venue = (data.venue || "").trim()
  const barHeight = venue ? 170 : 60
  // Personenzahl: eine eigene Zeile direkt unter dem QR-Code
  const persons = data.persons && data.persons > 0 ? Math.floor(data.persons) : 0
  const personsHeight = persons ? 70 : 0
  const height = HEIGHT + barHeight - 60 + personsHeight

  canvas.width = WIDTH
  canvas.height = height

  // Erst wenn die Schriften da sind, stimmt die Breitenmessung
  try {
    await document.fonts?.ready
  } catch {
    // ohne Font-API wird mit der Systemschrift gemessen
  }

  // Fehlerkorrektur "H" gleicht bis zu 30 % aus — nur deshalb darf mitten im
  // Code das Vereinslogo liegen, ohne dass er unlesbar wird
  const [logo, qr] = await Promise.all([
    loadImage("/images/logo.png"),
    QRCode.toDataURL(data.url, { width: 600, margin: 0, errorCorrectionLevel: "H" }).then(loadImage),
  ])

  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, WIDTH, height)

  const accent = data.invitation ? VIOLET : GREEN
  const accentDark = data.invitation ? VIOLET_DARK : GREEN_DARK

  // Kopfband
  ctx.fillStyle = accent
  ctx.fillRect(0, 0, WIDTH, 280)

  if (logo) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(150, 140, 70, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(logo, 80, 70, 140, 140)
    ctx.restore()
  }

  ctx.textAlign = "left"
  ctx.fillStyle = "#ffffff"
  ctx.font = "700 40px Outfit, system-ui, sans-serif"
  ctx.fillText("Syrische Gemeinschaft", 250, 120)
  ctx.font = "400 34px Outfit, system-ui, sans-serif"
  ctx.fillText("im Saarland", 250, 165)
  ctx.direction = "rtl"
  ctx.textAlign = "right"
  ctx.fillStyle = "rgba(255,255,255,.85)"
  ctx.font = "400 32px Outfit, system-ui, sans-serif"
  ctx.fillText("تجمع السوريين في سارلاند", WIDTH - 60, 165)
  ctx.direction = "ltr"

  // Veranstaltung, zweisprachig
  ctx.textAlign = "center"
  ctx.fillStyle = "rgba(255,255,255,.9)"
  if (data.eventTitle) {
    const size = fitText(ctx, data.eventTitle, WIDTH - 160, 30, 500)
    ctx.font = `500 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(data.eventTitle, WIDTH / 2, data.eventTitleAr ? 222 : 240)
  }
  if (data.eventTitleAr) {
    ctx.direction = "rtl"
    const size = fitText(ctx, data.eventTitleAr, WIDTH - 160, 28, 500)
    ctx.font = `500 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(data.eventTitleAr, WIDTH / 2, data.eventTitle ? 260 : 240)
    ctx.direction = "ltr"
  }

  // Nummer
  if (data.nr && data.invitation) {
    ctx.fillStyle = accent
    ctx.font = "600 30px Outfit, system-ui, sans-serif"
    ctx.fillText("Einladungsnummer  ·  \u200Fرقم الدعوة", WIDTH / 2, 328)
    ctx.font = "700 100px Outfit, system-ui, sans-serif"
    ctx.fillText(data.nr, WIDTH / 2, 422)
  } else if (data.nr) {
    ctx.fillStyle = accent
    ctx.font = "700 108px Outfit, system-ui, sans-serif"
    ctx.fillText(`#${data.nr}`, WIDTH / 2, 410)
  }

  // Namen — arabisch zuerst, das ist hier die gelesene Fassung
  let y = data.nr ? 500 : 440
  if (data.nameAr) {
    ctx.fillStyle = INK
    ctx.direction = "rtl"
    const size = fitText(ctx, data.nameAr, WIDTH - 120, 66, 700)
    ctx.font = `700 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(data.nameAr, WIDTH / 2, y)
    ctx.direction = "ltr"
    y += 62
  }
  if (data.name) {
    ctx.fillStyle = data.nameAr ? MUTED : INK
    const size = fitText(ctx, data.name, WIDTH - 120, data.nameAr ? 44 : 64, data.nameAr ? 500 : 700)
    ctx.font = `${data.nameAr ? 500 : 700} ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(data.name, WIDTH / 2, y)
    y += 52
  }

  // Links-nach-rechts-Marke um jeden Eintrag: sonst dreht die Bidi-Regel
  // mehrere arabische Angaben hintereinander um und "Sportart · Ehrung"
  // steht auf einmal verkehrt herum
  const meta = data.meta
    .filter(Boolean)
    .map((item) => `‎${item}‎`)
    .join("  ·  ")
  if (meta) {
    ctx.fillStyle = MUTED
    const size = fitText(ctx, meta, WIDTH - 140, 32, 400)
    ctx.font = `400 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(meta, WIDTH / 2, y)
  }

  // QR-Code mit heller Umrandung, damit er auf jedem Untergrund scharf bleibt.
  // Der Kasten endet ueber der Fusszeile, die wiederum ueber dem Farbbalken
  // liegt — deshalb sind die Werte fest und nicht relativ gerechnet.
  const qrSize = 460
  const qrX = (WIDTH - qrSize) / 2
  const qrY = 674
  ctx.fillStyle = "#ffffff"
  roundedRect(ctx, qrX - 28, qrY - 28, qrSize + 56, qrSize + 56, 32)
  ctx.fill()
  ctx.strokeStyle = data.invitation ? accent : "#e4e4e4"
  ctx.lineWidth = data.invitation ? 8 : 3
  roundedRect(ctx, qrX - 28, qrY - 28, qrSize + 56, qrSize + 56, 32)
  ctx.stroke()
  if (qr) ctx.drawImage(qr, qrX, qrY, qrSize, qrSize)

  // Vereinslogo in der Mitte des Codes. Es verdeckt rund 7 % der Flaeche,
  // die Fehlerkorrektur traegt das.
  if (qr && logo) {
    const badge = Math.round(qrSize * 0.26)
    const cx = WIDTH / 2
    const cy = qrY + qrSize / 2
    ctx.fillStyle = "#ffffff"
    roundedRect(ctx, cx - badge / 2 - 12, cy - badge / 2 - 12, badge + 24, badge + 24, 20)
    ctx.fill()
    ctx.drawImage(logo, cx - badge / 2, cy - badge / 2, badge, badge)
  }

  // Fusszeile zwischen QR-Kasten (endet bei 1162) und Farbbalken (ab 1290)
  if (persons) {
    // Der arabische Teil ist eingekapselt (RLI … PDI), damit die Zahl
    // dahinter nicht an die falsche Seite rutscht
    const label = data.invitation ? "Eingeladene Personen" : "Angemeldete Personen"
    const labelAr = data.invitation ? "عدد المدعوين" : "عدد الأشخاص"
    const line = `${label}: ${persons}  ·  ⁧${labelAr}: ${persons}⁩`
    ctx.fillStyle = accent
    const size = fitText(ctx, line, WIDTH - 120, 40, 700)
    ctx.font = `700 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(line, WIDTH / 2, 1228)
  }
  ctx.fillStyle = MUTED
  ctx.font = "500 30px Outfit, system-ui, sans-serif"
  ctx.fillText("Bitte am Eingang zeigen", WIDTH / 2, 1215 + personsHeight)
  ctx.direction = "rtl"
  ctx.fillText("يرجى إبرازه عند المدخل", WIDTH / 2, 1260 + personsHeight)
  ctx.direction = "ltr"

  ctx.fillStyle = accentDark
  ctx.fillRect(0, height - barHeight, WIDTH, barHeight)
  if (venue) {
    // Wann und wo — gross genug, um es auf dem Handy ohne Zoomen zu lesen
    const top = height - barHeight
    ctx.fillStyle = "#ffffff"
    if (when) {
      const size = fitText(ctx, when, WIDTH - 100, 44, 700)
      ctx.font = `700 ${size}px Outfit, system-ui, sans-serif`
      ctx.fillText(when, WIDTH / 2, top + 72)
    }
    ctx.fillStyle = "rgba(255,255,255,.92)"
    const size = fitText(ctx, venue, WIDTH - 100, 36, 500)
    ctx.font = `500 ${size}px Outfit, system-ui, sans-serif`
    ctx.fillText(venue, WIDTH / 2, when ? top + 128 : top + 100)
  } else if (when) {
    ctx.fillStyle = "rgba(255,255,255,.9)"
    ctx.font = "500 28px Outfit, system-ui, sans-serif"
    ctx.fillText(when, WIDTH / 2, height - 22)
  }
}

// Karte ohne sichtbares Canvas erzeugen — fuer den Teilen-Knopf in der Liste,
// der keine Vorschau braucht
export async function renderCard(data: CardData): Promise<Blob | null> {
  const canvas = document.createElement("canvas")
  await drawCard(canvas, data)
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
}

export function cardFileName(data: Pick<CardData, "nr" | "name">): string {
  const art = /^E-/.test(data.nr) ? "Einladung" : "Teilnehmer"
  return `${art}-${data.nr || data.name || "Ausweis"}.png`.replace(/\s+/g, "-")
}

export type ShareOutcome = "shared" | "saved" | "aborted"

// Erst das Teilen-Menue des Geraets, sonst herunterladen. Ein Abbruch durch
// die Person ist kein Fehler und auch kein Versand.
export async function shareImage(
  blob: Blob,
  fileName: string,
  title: string,
): Promise<ShareOutcome> {
  const file = new File([blob], fileName, { type: "image/png" })

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return "shared"
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return "aborted"
    }
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()
  // Erst freigeben, wenn der Browser den Download angestossen hat
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return "saved"
}

// Vermerken, dass die Person ihren Ausweis hat.
//
// Heikel ist der Zeitpunkt: Sobald WhatsApp in den Vordergrund kommt, friert
// der Browser die Seite ein. Eine laufende Anfrage kann dann einfach
// verschwinden — sie schlaegt nicht fehl, sie kommt nur nie an. Deshalb wird
// jeder Vermerk zuerst im Browser festgehalten und erst gestrichen, wenn der
// Server ihn bestaetigt hat. Offene Vermerke gehen beim naechsten Blick auf
// die Seite erneut raus, notfalls Tage spaeter.

const SPEICHER = "sgis:qr-geteilt-offen"

type Offen = Record<string, string> // Einsendungs-ID -> Formular-ID

// Der Zwischenspeicher ist nur das Sicherheitsnetz. Er kann fehlen — in einem
// privaten Fenster, bei gesperrtem Seitenspeicher, in manchem In-App-Browser.
// Deshalb darf der Versand nie davon abhaengen, dass er funktioniert.
function lesen(): Offen {
  try {
    return JSON.parse(localStorage.getItem(SPEICHER) || "{}") as Offen
  } catch {
    return {}
  }
}

function merken(formId: string, ids: string[]) {
  try {
    const offen = lesen()
    for (const id of ids) offen[id] = formId
    localStorage.setItem(SPEICHER, JSON.stringify(offen))
  } catch {
    // ohne Zwischenspeicher bleibt der unmittelbare Versand unten
  }
}

function vergessen(ids: string[]) {
  try {
    const offen = lesen()
    for (const id of ids) delete offen[id]
    localStorage.setItem(SPEICHER, JSON.stringify(offen))
  } catch {
    // nichts zu streichen
  }
}

// keepalive: stellt die Anfrage auch dann noch zu, wenn WhatsApp in den
// Vordergrund kommt und der Browser die Seite einfriert
async function senden(formId: string, ids: string[]): Promise<boolean> {
  try {
    const res = await fetch("/api/admin/participants/qr-shared", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ formId, ids, shared: true }),
      keepalive: true,
    })
    return res.ok
  } catch {
    return false
  }
}

let laeuft = false

// Was beim ersten Versuch nicht ankam, spaeter nachreichen
async function nachholen(): Promise<void> {
  if (laeuft) return
  const offen = lesen()
  if (Object.keys(offen).length === 0) return

  laeuft = true
  try {
    const jeFormular = new Map<string, string[]>()
    for (const [id, formId] of Object.entries(offen)) {
      jeFormular.set(formId, [...(jeFormular.get(formId) || []), id])
    }
    for (const [formId, formIds] of jeFormular) {
      // In Haeppchen, damit eine Anfrage nicht zu gross wird
      for (let i = 0; i < formIds.length; i += 50) {
        const teil = formIds.slice(i, i + 50)
        if (await senden(formId, teil)) vergessen(teil)
      }
    }
  } finally {
    laeuft = false
  }
}

let lauscht = false

function lauschen() {
  if (lauscht || typeof document === "undefined") return
  lauscht = true
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") nachholen()
  })
  // Auch nach einem Neuladen: was offen blieb, geht jetzt raus
  nachholen()
}

export function markQrShared(formId: string, id: string): Promise<boolean> {
  return markManyQrShared(formId, [id])
}

// Liefert, ob der Server den Vermerk bestaetigt hat. Ein false heisst nicht,
// dass er verloren ist — er liegt dann im Zwischenspeicher und geht spaeter
// erneut raus —, aber der Knopf kann es anzeigen, statt Sicherheit
// vorzutaeuschen.
export function markManyQrShared(formId: string, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return Promise.resolve(true)

  // Erst merken, dann senden: Bricht der Versand ab, ist der Vermerk schon
  // gesichert. Gesendet wird aber in jedem Fall — auch wenn das Merken
  // fehlgeschlagen ist.
  merken(formId, ids)
  lauschen()

  return senden(formId, ids).then((ok) => {
    if (ok) vergessen(ids)
    return ok
  })
}
