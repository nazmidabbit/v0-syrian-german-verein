# Einlass mit QR-Code

Jeder Teilnehmer hat eine feste Nummer und einen QR-Code. Am Eingang wird der
Code gescannt: Grün heißt angemeldet und eingelassen, Rot heißt nicht auf der
Liste. Wer den Ausweis vergessen hat, wird über seine Nummer gefunden.

---

## Was gebaut wurde

| Datei | Zweck |
| --- | --- |
| `scripts/import-participants.mjs` | Namen aus den Ehrungslisten (.docx) in die Teilnehmerliste übernehmen |
| `app/admin/einlass/page.tsx` | Einlasskontrolle: Kamera-Scanner, Nummerneingabe, Zähler |
| `app/admin/einlass/ausweise/page.tsx` | Teilnehmerausweise mit QR-Code zum Ausdrucken |
| `lib/participant-card.ts` | Zeichnet den Ausweis auf ein Canvas und reicht ihn zum Teilen weiter |
| `components/participant-qr-share.tsx` | Ausweis mit Vorschau in der Detailansicht |
| `components/participant-share-button.tsx` | Teilen-Knopf auf jeder Kachel der Liste |
| `components/participant-bulk-share.tsx` | Alle angezeigten Ausweise auf einmal teilen |
| `app/api/admin/participants/checkin/route.ts` | Code nachschlagen und ein- beziehungsweise auschecken |
| `app/api/admin/participants/qr-shared/route.ts` | Vermerk, dass jemand seinen Ausweis bekommen hat |
| `app/api/admin/participants/status/route.ts` | Absagen und Wiederanmelden |
| `app/api/admin/participants/name/route.ts` | Namen berichtigen, alte Schreibweise aufheben |
| `components/participant-name-edit.tsx` | Maske dafür in der Detailansicht |

Beide Seiten liegen unter der Berechtigung **Teilnehmer**. Wer am Eingang
steht, braucht damit keinen Zugriff auf Formulare oder Mitgliedsanträge.

---

## Bestätigungsmail mit QR-Code

Wer sich über ein Anmeldeformular anmeldet, bekommt den Einlass-Code sofort
per Mail: QR-Code als Bild und darunter die **Referenznummer**. Die
Referenznummer ist die Teilnehmernummer – am Eingang lässt sie sich eintippen,
wenn der Code nicht gelesen wird.

Das gilt, wenn alle drei Punkte zutreffen:

- Das Formular ist mit einer Veranstaltung verknüpft (oder wird schon
  nummeriert).
- Das Formular hat ein E-Mail-Feld und die Person hat es ausgefüllt.
- Die Anmeldung ist bestätigt. Wer auf der Warteliste steht, bekommt nur den
  Wartelisten-Hinweis ohne Code.

Formulare ohne Veranstaltung (z. B. eine Umfrage) schicken weiter die einfache
Eingangsbestätigung.

Die Mail enthält zusätzlich den Knopf **Einlass-Code anzeigen**. Er öffnet
`/anmeldung/<id>?k=<Schlüssel>` – dieselbe Karte im Browser, falls das
Mailprogramm Bilder unterdrückt. Ohne gültigen Schlüssel gibt es die Seite
nicht. Nach dem Absenden sagt das Formular, dass diese Mail unterwegs ist, und
bittet, auch im Spam-Ordner nachzusehen.

### Mehrere Personen in einer Anmeldung

Der Feldtyp **Anzahl Personen** (Feld-Maske, auch als Basisfeld) lässt die
anmeldende Person wählen, wie viele kommen – sich selbst mitgezählt, höchstens
20. Je Formular gibt es höchstens ein solches Feld.

- Für jede Person wird eine fortlaufende Nummer reserviert: Wer zu viert kommt
  und als Nächstes die 12 bekäme, erhält **12 – 15**. Gespeichert wird die
  erste Nummer als `teilnehmer_nr`, die letzte als `teilnehmer_nr_bis`.
- Bestätigungsmail, Erfolgsseite und Einlass-Karte nennen die Nummern und die
  Zahl der angemeldeten Personen.
- Die Höchstzahl der Teilnehmenden zählt Personen, nicht Anmeldungen. Passt
  eine Gruppe nicht mehr ganz hinein, wird sie nicht geteilt: Warteliste oder
  Hinweis, wie viele Plätze noch frei sind.
- Es bleibt **ein** QR-Code für die ganze Gruppe. Am Eingang zeigt der Scan
  groß „4 Personen"; eingecheckt wird die Anmeldung als Ganzes. Jede Nummer
  des Blocks findet die Anmeldung.

Als Personen-Feld gilt der Feldtyp „Anzahl Personen" – und ebenso ein
Zahlenfeld mit dem Feldschlüssel `anzahl_der_personen`, `anzahl_personen` oder
`personen` (siehe `personsField` in `lib/forms.ts`). Andere Zahlenfelder
reservieren nichts. Anmeldungen aus der Zeit davor behalten ihre eine Nummer;
ihre Personenzahl wird trotzdem überall aus dem Feld angezeigt.

### Selbst stornieren

Auf der Seite „Einlass-Code anzeigen" steht unter dem Code **Anmeldung
stornieren** (mit Rückfrage). Danach ist die Anmeldung „Abgesagt", der Code
wird am Eingang abgewiesen, und die Person bekommt eine kurze Bestätigung per
Mail. Gelöscht wird nichts: In der Teilnehmerliste lässt sich die Absage
zurücknehmen. Wer schon eingecheckt ist, kann nicht mehr selbst stornieren.

### Eintritt bar am Eingang

In den Anmelde-Einstellungen des Formulars steht **Eintritt pro Person (€)**.
Ist dort ein Betrag eingetragen, lässt der Scan allein niemanden mehr ein:

1. Scan → blaue Karte „Erst kassieren" mit dem Betrag, z. B.
   *5 Personen × 5,00 € = 25,00 €*.
2. Kommen weniger oder mehr Personen als angemeldet, lässt sich die Zahl mit
   − / + anpassen; der Betrag rechnet mit.
3. **Bezahlt (bar) – einlassen** bucht die Zahlung und den Einlass zusammen.
   „Nicht bezahlt" schließt die Karte, ohne etwas zu buchen.

Wer schon bezahlt hat, wird beim nächsten Scan als „War schon da" mit dem
bezahlten Betrag angezeigt. „Check-in zurücknehmen" nimmt auch die Zahlung
zurück. Oben auf der Einlass-Seite steht die **Kasse**: Summe und Personenzahl
aller Barzahlungen – zum Abgleich mit dem Geld in der Kasse.

Gespeichert wird die Zahlung an der Anmeldung (`bezahlt_am`, `bezahlt_cents`,
`bezahlt_personen`, `bezahlt_von`), der Preis in `forms.entry_fee_cents`.
Dafür einmalig `supabase-migrations/entry-fee.sql` ausführen – vorher lässt
sich kein Eintritt speichern und der Einlass arbeitet wie bisher.

Das gilt für Anmeldungen über Formulare. Online verkaufte Tickets sind schon
bezahlt und werden wie bisher direkt eingelassen.

### Teilnehmer von Hand anlegen

Unter `/admin/teilnehmer` legt **Teilnehmer anlegen** jemanden ohne
Online-Anmeldung an: Vorname, Nachname, Anzahl Personen, auf Wunsch E-Mail mit
Bestätigung. Die Person bekommt Nummer(n) und QR-Code wie alle anderen;
Höchstzahl und Anmeldeschluss gelten dabei nicht.

Mit dem Haken **Eintritt frei** (`eintritt_frei: "ja"` an der Anmeldung) lässt
der Scan sie ohne Kassieren ein und zeigt „Eintritt frei". Ohne Haken gilt der
normale Eintritt. Wer angelegt hat, steht in `angelegt_von`.

### Teilnehmerliste: Sortierung und Ansichten

Unter `/admin/teilnehmer` lässt sich nach Nummer, Name, Anmeldezeit,
Personenzahl und Einlass sortieren. Drei Ansichten: **Kacheln** (wie bisher),
**Kompakt** (eine Zeile je Anmeldung) und **Liste** (Tabelle mit Nummer, Name,
Personen, Anmeldezeit, Status, Einlass). Kontaktdaten bleiben in der
Detailansicht. Auswahl und Sortierung merkt sich der Browser.

Dieser Feldtyp und die **Mehrfachauswahl** brauchen einmalig
`supabase-migrations/form-field-types.sql`.

## Vor der Veranstaltung

1. **Ausweise drucken.** Admin → Einlass → „Ausweise drucken". Zehn Ausweise
   pro A4-Seite, mit Nummer, Namen auf Deutsch und Arabisch, Sportart, Ehrung
   und QR-Code. Am besten auf festeres Papier, dann halten sie den Abend durch.
2. **Ausweise verteilen.** Mit der Einladung, oder einzeln als Bild. Für den
   schnellen Weg sitzt in der Teilnehmerliste links oben auf jeder Kachel ein
   **Teilen-Knopf** — einmal antippen, das Teilen-Menü geht auf, fertig. Wer
   den Ausweis vorher sehen will, tippt die Kachel an und findet ihn unten in
   der Detailansicht mit „Teilen" und „Speichern".

   Auf dem Handy öffnet „Teilen" direkt WhatsApp; am Rechner wird die Datei
   gespeichert. Der QR-Code funktioniert auch vom Handydisplay.

   Sobald eine Karte weitergegeben ist, gilt die Person als eingeladen und
   wird doppelt markiert: ein grünes Häkchen oben rechts auf der Kachel und
   darunter die Zeile **„Eingeladen · تمت الدعوة"** mit Datum. Der Zähler
   **Eingeladen** zeigt den Gesamtstand.

   Rechts neben den Status-Filtern steht der Einladungsfilter:
   **Alle · Eingeladen · Nicht eingeladen**. „Nicht eingeladen" lässt genau
   die übrig, die noch dran sind — sie verschwinden daraus, sobald du geteilt
   hast. Ist die Liste leer, sind alle versorgt.

   Der Vermerk wird beim Teilen *und* beim Speichern gesetzt, einzeln wie im
   Sammelversand; bricht man den Teilen-Dialog ab, passiert nichts.

3. **Alte Check-ins zurücksetzen.** Wurde vorher getestet, stehen noch
   Häkchen in der Liste. Zurücknehmen lassen sie sich einzeln unter
   Formulare → Ergebnisse oder direkt beim Scan über „Check-in zurücknehmen".

### Wenn jemand absagt

Admin → Teilnehmer → Person antippen → **„Hat abgesagt"**. Die Person bleibt
mit ihrer Nummer in der Liste, zählt aber nicht mehr als angemeldet, und ein
bereits gesetzter Check-in wird zurückgenommen. Über den Filter **Abgesagt**
sieht man alle Absagen, im Detailfenster steht **„Wieder anmelden"** bereit,
falls es sich doch noch ändert.

Kommt jemand trotz Absage und lässt scannen, zeigt der Eingang **rot „Hat
abgesagt · اعتذر عن الحضور"** — eingelassen wird er nicht stillschweigend.

> **Absagen statt löschen.**
> Die Nummer folgt der Reihenfolge im Dokument. Wird jemand mitten aus der
> Liste entfernt, stimmen die bereits gedruckten und verschickten Ausweise
> nicht mehr, und es ist nicht mehr nachvollziehbar, wer eingeladen war.
> Deshalb bleibt die Person stehen und wird nur als abgesagt geführt.
>
> Endgültig löschen — samt hochgeladenem Foto, wie es die DSGVO bei einem
> Löschverlangen verlangt — geht weiterhin unter Formulare → Ergebnisse, und
> zwar nur mit der Berechtigung „formulare".

### Einen Namen berichtigen

Admin → Teilnehmer → Person antippen → **„Name ändern"**. Dort stehen Vorname,
Nachname und der arabische Name.

Die bisherige Schreibweise wird dabei aufgehoben. Das ist kein Beiwerk: Das
Import-Skript erkennt Personen am Namen, und ohne diesen Vermerk fände es
jemanden nach einer Korrektur nicht wieder und legte ihn ein zweites Mal an.

> **Wer seine Karte schon hat, braucht nach einer Namensänderung eine neue.**
> Der QR-Code bleibt gültig — er hängt nicht am Namen —, aber auf dem Ausweis
> steht noch die alte Schreibweise.

### Die Richtigen finden

Über der Liste stehen sechs Auswahlmenüs: **Sportart · Liste · Ehrung ·
Kategorie · Verein · Notiz**. Sie lassen sich kombinieren — „Ringen" plus
„ميدالية" zeigt die fünfzehn Ringer mit Medaille, „Notiz: ضيف" die achtzehn
Gäste von außerhalb. Neben jedem Wert steht, wie viele Personen ihn haben;
Werte, die niemand hat, tauchen gar nicht erst auf.

Das Suchfeld daneben durchsucht alles Übrige: Namen auf Deutsch und Arabisch,
Nummer, Funktion, Verein, Notizen. Die Funktion (لاعب, حكم كرة قدم, …) hat über
vierzig verschiedene Werte und steht deshalb bewusst nicht als Menü da — dafür
ist die Suche schneller.

Unter den Filtern steht, wie viele übrig sind, und rechts daneben
**„N Ausweise teilen"**: damit gehen alle angezeigten Ausweise in einem Rutsch
ins Teilen-Menü — etwa die einer Mannschaft an deren Trainer. Über dreißig
Stück nimmt WhatsApp nicht an, dann bittet der Knopf um eine engere Auswahl.
Wo kein Teilen-Menü für mehrere Dateien da ist, werden sie einzeln gespeichert.

> **Der Vermerk übersteht den Wechsel zu WhatsApp.**
> Sobald eine andere App in den Vordergrund kommt, friert der Browser die
> Seite ein. Eine laufende Anfrage kann dann einfach verschwinden — sie
> schlägt nicht fehl, sie kommt nur nie an. Deshalb geht jeder Vermerk sofort
> an den Server *und* wird zugleich im Browser vorgemerkt; gestrichen wird er
> erst, wenn der Server bestätigt hat. Was offen bleibt, geht beim nächsten
> Blick auf die Seite erneut raus — auch nach einem Neuladen.
>
> Bestätigt der Server nicht sofort, zeigt der Teilen-Knopf ein gelbes
> Warnzeichen statt des grünen Häkchens. Dann ist der Ausweis zwar draußen,
> der Vermerk aber noch unterwegs — nach dem nächsten Laden der Seite steht er.

## Am Eingang

1. **Admin → Einlass öffnen** und auf „Scannen starten" tippen. Der Browser
   fragt einmal nach der Kamera.
2. **QR-Code vor die Kamera halten.** Die Rückmeldung kommt dreifach — die
   ganze Seite blitzt kurz in der Farbe auf, dazu ein Ton und ein Vibrieren,
   und darunter steht das Ergebnis in groß mit Name und Nummer:

   | Farbe | Ton | Bedeutung |
   | --- | --- | --- |
   | Grün — *Eingelassen* | zwei helle Töne | angemeldet, Check-in gerade gesetzt |
   | Gelb — *War schon da* | ein mittlerer Ton | der Code wurde bereits gescannt, mit Uhrzeit |
   | Rot — *Nicht angemeldet* | zwei tiefe Töne | der Code gehört zu niemandem auf der Liste |
   | Rot — *Hat abgesagt* | zwei tiefe Töne | die Person hat abgesagt und wird nicht eingecheckt |

   So muss am Eingang niemand auf den Bildschirm starren. Der Ton lässt sich
   über das Lautsprecher-Symbol oben abschalten; Farbe und Vibration bleiben.
   Der Ton startet erst nach dem ersten Antippen — das verlangen die Browser
   so, damit Seiten nicht von allein lärmen.

3. **Ohne Ausweis:** Nummer unten eintippen und auf „Prüfen" tippen. Wer seine
   Nummer nicht weiß, wird unter Admin → Teilnehmer über die Suche gefunden —
   dort steht die Nummer vor dem Namen.

Der Zähler oben zeigt durchgehend, wie viele schon da sind und wie viele noch
fehlen. Derselbe Code wird innerhalb von vier Sekunden nicht doppelt gebucht,
und ein zweiter Scan überschreibt die erste Uhrzeit nicht.

> **Die Kamera braucht https.** Auf sygs.de ist das erfüllt. Über eine
> IP-Adresse im WLAN der Halle startet der Scanner nicht — dann bleibt die
> Nummerneingabe.

---

## Die Teilnehmerliste ergänzen

Kommen Namen dazu oder ändert sich eine Liste, wird dieselbe Datei erneut
eingelesen:

```bash
# Probelauf — schreibt nichts, nur scripts/import-vorschau.json
node scripts/import-participants.mjs "pfad/zu/listen.docx"

# Übernehmen
node scripts/import-participants.mjs "pfad/zu/listen.docx" --apply
```

Der Lauf ist wiederholbar. Wer schon in der Liste steht, wird am Namen erkannt
und nicht doppelt angelegt; bestehende Angaben bleiben stehen, es werden nur
leere Felder gefüllt. Personen, die sich selbst über das Formular angemeldet
haben, behalten ihre eigenen Angaben und bekommen nur eine Nummer.

> **Eine einmal vergebene Nummer bleibt.**
> Wer schon eine Nummer hat, behält sie bei jedem weiteren Lauf — auch wenn er
> im Dokument inzwischen an anderer Stelle steht. Sonst würden bereits
> gedruckte und verschickte Ausweise falsch. Neue Personen bekommen die
> nächsten freien Nummern.
>
> **Nur beim allerersten Lauf** folgt die Nummerierung der Reihenfolge im
> Dokument. Sind die Ausweise schon
> gedruckt, neue Namen besser hinten anhängen — oder nach dem Import neu
> drucken. Der QR-Code selbst bleibt immer gültig, er hängt nicht an der
> Nummer.

Zwei Schreibweisen desselben Namens erkennt das Skript nur, wenn sie sich
ähneln. Fällt ihm ein Paar auf, meldet es das im Probelauf und schlägt vor,
den arabischen Namen an der vorhandenen Anmeldung einzutragen — danach führt
der nächste Lauf beide zusammen.

---

## Was der QR-Code enthält

Die Adresse der Einlass-Seite mit der ID der Anmeldung, zum Beispiel
`https://sygs.de/admin/einlass?c=52e0f163-…`. Das hat zwei Vorteile: Der
eingebaute Scanner liest sie, und wer den Code mit der normalen Kamera-App
seines Handys scannt, landet direkt auf der Einlass-Seite, die den Code sofort
prüft — nach dem Login, denn die Seite ist nicht öffentlich.

Die ID steht in keinem Zusammenhang mit der Nummer auf dem Ausweis. Ein
geratener Code trifft deshalb niemanden.

In der Mitte des Codes liegt das Vereinslogo. Das geht, weil die Codes mit der
Fehlerkorrektur-Stufe **H** erzeugt werden: Sie gleicht bis zu 30 % Verlust
aus, das Logo verdeckt rund 7 %. Geprüft wurde das mit demselben Decoder, den
auch der Scanner benutzt.

> **Wer das Logo größer zieht, muss neu prüfen.**
> Der Wert steht in `components/participant-qr-share.tsx` (`qrSize * 0.26`)
> und in `app/admin/einlass/ausweise/page.tsx` (`w-[6mm]` bei 24 mm Code).
> Ab etwa einem Drittel der Kantenlänge wird es eng.

## Sondereinladungen (Einladungsnummer)

Von Hand angelegte Teilnehmer bekommen eine eigene Nummernreihe je Formular: `E-1`, `E-2`, …
(`data.einladung_nr`), eine Nummer je Einladung, egal wie viele Personen mitkommen. Die Nummer
steht über dem QR-Code; Sondereinladungen sind in Liste, Ausweis-Bild, Mail und auf der Seite mit
dem Einlass-Code violett. Am Einlass findet auch die Eingabe `E-7`, `e7` oder `E 7` die Einladung.
Die E-Mail-Adresse ist beim Anlegen freiwillig.

## Adresse und Uhrzeit unter dem QR-Code

In den Anmelde-Einstellungen des Formulars gibt es „Uhrzeit der Veranstaltung“ und „Adresse der
Veranstaltung“ (`forms.event_time`, `forms.venue`; Migration `supabase-migrations/event-venue.sql`).
Das Datum kommt von der verknüpften Veranstaltung. Ist eine Adresse eingetragen, stehen Datum,
Uhrzeit und Adresse unter dem QR-Code: im Fußbalken des Ausweis-Bildes, in der Bestätigungsmail
und auf der Seite mit dem Einlass-Code. Ohne die Spalten oder ohne Eintrag bleibt alles wie bisher.
Schon geteilte Bilder ändern sich nicht — sie müssen neu geteilt werden.
