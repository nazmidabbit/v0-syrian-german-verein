// Teilnehmer-Darstellung: entscheidet, welche Formularfelder auf einer Karte
// und welche in der Vollbild-Anzeige gezeigt werden.
//
// Der Formular-Baukasten laesst beliebige Felder zu, deshalb wird hier nach
// Feldtyp und Schluessel eingeteilt statt fest verdrahtet.

import { personsOf, type FieldType } from "./forms"

export interface ParticipantField {
  field_key: string
  label: string
  field_type: FieldType | string
}

export interface Participant {
  id: string
  data: Record<string, string | boolean>
  created_at: string
  status: "confirmed" | "waitlist" | "cancelled"
  checked_in_at: string | null
  email: string
}

// Angaben aus den Ehrungslisten (siehe scripts/import-participants.mjs).
// Sie stehen bewusst nicht im Formular-Baukasten — sonst taeuchten sie im
// oeffentlichen Anmeldeformular auf — werden aber ueberall gezeigt, wo
// Teilnehmer sichtbar sind.
export const LIST_FIELDS = [
  { key: "rolle_ar", label: "Funktion", label_ar: "الصفة" },
  { key: "kategorie_ar", label: "Kategorie", label_ar: "الفئة" },
  { key: "ehrung_ar", label: "Ehrung", label_ar: "نوع التكريم" },
  { key: "liste_ar", label: "Liste", label_ar: "القائمة" },
  { key: "notiz_ar", label: "Notiz", label_ar: "ملاحظات" },
] as const

// Felder, nach denen sich die Liste eingrenzen laesst. Bewusst nur solche mit
// wenigen, wiederkehrenden Werten — die Funktion (rolle_ar) hat ueber vierzig
// verschiedene und gehoert deshalb in die Volltextsuche, nicht in ein Menue.
export const FILTER_FIELDS = [
  { key: "sportart", label: "Sportart", label_ar: "نوع اللعبة" },
  { key: "liste_ar", label: "Liste", label_ar: "القائمة" },
  { key: "ehrung_ar", label: "Ehrung", label_ar: "نوع التكريم" },
  { key: "kategorie_ar", label: "Kategorie", label_ar: "الفئة" },
  { key: "name_des_vereins", label: "Verein", label_ar: "النادي" },
  { key: "notiz_ar", label: "Notiz", label_ar: "ملاحظات" },
  { key: "qr_geteilt_von", label: "Eingeladen von", label_ar: "من قام بالدعوة" },
] as const

export type FilterValues = Record<string, string>

// Vorhandene Werte eines Feldes mit ihrer Haeufigkeit, haeufigste zuerst.
// Was niemand hat, steht auch nicht im Menue.
export function filterOptions(
  participants: Participant[],
  key: string,
): { value: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const p of participants) {
    const value = fieldValue(p, key)
    if (value) counts.set(value, (counts.get(value) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "de"))
}

export function matchesFilters(p: Participant, filters: FilterValues): boolean {
  return Object.entries(filters).every(([key, value]) => !value || fieldValue(p, key) === value)
}

// Sondereinladung: vom Verein von Hand angelegt, mit eigener Nummernreihe.
// Liefert die Einladungsnummer in der gezeigten Form ("E-7") oder "".
export function participantInvitation(p: { data: Record<string, unknown> }): string {
  const value = p.data["einladung_nr"]
  return typeof value === "string" && value.trim() ? `E-${value.trim()}` : ""
}

// Laufende Nummer auf dem Ausweis und im QR-Code. Bei einer Sondereinladung
// ist das die Einladungsnummer — sie hat Vorrang vor einer alten Teilnehmernummer.
export function participantNumber(p: Participant): string {
  const invitation = participantInvitation(p)
  if (invitation) return invitation
  const value = p.data["teilnehmer_nr"]
  return typeof value === "string" ? value.trim() : ""
}

// Letzte Nummer, wenn die Anmeldung mehrere Personen umfasst
export function participantNumberTo(p: Participant): string {
  // Sondereinladung fuer mehrere Personen: eigener Block E-42 bis E-45,
  // gezeigt als "E-42–45"
  const value = p.data[participantInvitation(p) ? "einladung_nr_bis" : "teilnehmer_nr_bis"]
  return typeof value === "string" ? value.trim() : ""
}

// Wie viele Personen mit dieser Anmeldung kommen: der reservierte
// Nummernblock, sonst die Angabe im Personen-Feld des Formulars
export function participantPersons(p: Participant, fields: ParticipantField[] = []): number {
  const von = Number(participantNumber(p).replace(/^E-/, ""))
  const bis = Number(participantNumberTo(p))
  if (von && bis > von) return bis - von + 1
  return personsOf(fields, p.data)
}

export type ParticipantSort = "nr" | "nr_desc" | "name" | "newest" | "persons" | "checked_in"

export const PARTICIPANT_SORTS: { value: ParticipantSort; label: string }[] = [
  { value: "nr", label: "Nummer (1 → n)" },
  { value: "nr_desc", label: "Nummer (n → 1)" },
  { value: "name", label: "Name (A → Z)" },
  { value: "newest", label: "Neueste Anmeldung zuerst" },
  { value: "persons", label: "Meiste Personen zuerst" },
  { value: "checked_in", label: "Eingecheckte zuerst" },
]

// Sortiert eine Kopie. Wer keine Nummer hat, steht bei der Nummern-Sortierung hinten.
export function sortParticipants(
  list: Participant[],
  fields: ParticipantField[],
  sort: ParticipantSort,
): Participant[] {
  // Sondereinladungen stehen nach den Anmeldungen, unter sich nach ihrer Nummer
  const nr = (p: Participant) =>
    participantInvitation(p)
      ? 1_000_000 + (Number(p.data["einladung_nr"]) || 0)
      : Number(participantNumber(p)) || Number.MAX_SAFE_INTEGER
  const byNr = (a: Participant, b: Participant) => nr(a) - nr(b)
  const copy = [...list]
  switch (sort) {
    case "nr":
      return copy.sort(byNr)
    case "nr_desc":
      return copy.sort((a, b) => (nr(b) === Number.MAX_SAFE_INTEGER ? 0 : nr(b)) - (nr(a) === Number.MAX_SAFE_INTEGER ? 0 : nr(a)))
    case "name":
      return copy.sort((a, b) => participantName(fields, a).localeCompare(participantName(fields, b), "de"))
    case "newest":
      return copy.sort((a, b) => b.created_at.localeCompare(a.created_at))
    case "persons":
      return copy.sort((a, b) => participantPersons(b, fields) - participantPersons(a, fields) || byNr(a, b))
    case "checked_in":
      return copy.sort(
        (a, b) => (b.checked_in_at || "").localeCompare(a.checked_in_at || "") || byNr(a, b),
      )
  }
}

export function participantNameAr(p: Participant): string {
  const value = p.data["name_ar"]
  return typeof value === "string" ? value.trim() : ""
}

// Wann der Ausweis an die Person weitergegeben wurde — leer heisst: noch nicht
export function participantSharedAt(p: Participant): string {
  const value = p.data["qr_geteilt_am"]
  return typeof value === "string" ? value.trim() : ""
}

// Wer ihn weitergegeben hat. Bei Einladungen aus der Zeit vor dieser
// Aufzeichnung leer — das heisst nicht "niemand", sondern "nicht vermerkt".
export function participantSharedBy(p: Participant): string {
  const value = p.data["qr_geteilt_von"]
  return typeof value === "string" ? value.trim() : ""
}

// Nur fuer die Anzeige: Die Helfer sind mit ihrer E-Mail hinterlegt, und
// "oday.alshikh.dev@gmail.com" sprengt jede Kachel. Gespeichert bleibt die
// volle Adresse, damit sie eindeutig ist.
export function kurzName(value: string): string {
  const at = value.indexOf("@")
  return at > 0 ? value.slice(0, at) : value
}

// Gefuellte Listen-Angaben in fester Reihenfolge
export function listValues(p: Participant): { key: string; label: string; label_ar: string; value: string }[] {
  return LIST_FIELDS.map((f) => ({ ...f, value: fieldValue(p, f.key) })).filter((f) => f.value)
}

// Kontaktdaten und Anschrift: gehoeren in die Detailansicht, niemals auf
// eine Leinwand vor Publikum.
const CONTACT_TYPES = new Set(["email", "tel"])
const ADDRESS_KEYS = new Set(["street", "postal_code", "city", "address", "plz", "ort"])
const NAME_KEYS = ["first_name", "last_name"]

// Freitext ist fuer eine Kachel zu lang
const LONG_TYPES = new Set(["textarea"])

export function photoField(fields: ParticipantField[]): ParticipantField | undefined {
  return fields.find((f) => f.field_type === "photo")
}

// Anzeigename: Vor- und Nachname, sonst das erste Textfeld
export function participantName(fields: ParticipantField[], p: Participant): string {
  const parts = NAME_KEYS.map((key) => p.data[key])
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim())

  if (parts.length > 0) return parts.join(" ")

  const firstText = fields.find((f) => f.field_type === "text")
  const fallback = firstText ? p.data[firstText.field_key] : ""
  return typeof fallback === "string" && fallback.trim() ? fallback.trim() : "Ohne Namen"
}

export function participantInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase()
}

// Felder, die eine Person kurz beschreiben (z. B. Sportart, Verein).
// Bewusst ohne Name, Foto, Kontakt, Anschrift und Freitext.
export function highlightFields(fields: ParticipantField[]): ParticipantField[] {
  return fields.filter(
    (f) =>
      f.field_type !== "photo" &&
      !NAME_KEYS.includes(f.field_key) &&
      !CONTACT_TYPES.has(f.field_type) &&
      !ADDRESS_KEYS.has(f.field_key) &&
      !LONG_TYPES.has(f.field_type) &&
      f.field_type !== "date",
  )
}

// Alles Uebrige — nur in der Detailansicht sichtbar
export function detailFields(fields: ParticipantField[]): ParticipantField[] {
  const shown = new Set(highlightFields(fields).map((f) => f.field_key))
  return fields.filter(
    (f) => f.field_type !== "photo" && !NAME_KEYS.includes(f.field_key) && !shown.has(f.field_key),
  )
}

export function fieldValue(p: Participant, key: string): string {
  const value = p.data[key]
  if (typeof value === "boolean") return value ? "Ja" : "Nein"
  return typeof value === "string" ? value.trim() : ""
}

// Sucht ueber Name und alle Textwerte, damit auch "Fußball" oder ein
// Vereinsname trifft
export function matchesSearch(fields: ParticipantField[], p: Participant, term: string): boolean {
  const needle = term.trim().toLowerCase()
  if (!needle) return true

  const haystack = [
    participantName(fields, p),
    ...Object.values(p.data).map((v) => (typeof v === "string" ? v : "")),
  ]
    .join(" ")
    .toLowerCase()

  return haystack.includes(needle)
}
