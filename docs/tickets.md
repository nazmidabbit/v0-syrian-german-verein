# Ticketverkauf mit QR-Code

Bei einer Veranstaltung können Besucher Tickets kaufen. Es gibt mehrere
Ticketarten (z. B. Erwachsene, Kinder, Mitglieder), und jedes Ticket hat einen
eigenen QR-Code. Am Eingang wird der Code mit dem bestehenden Einlass-Scanner
geprüft.

Der Käufer wählt je Ticketart die Anzahl, die Summe wird in einer Zahlung
beglichen. Jedes Ticket trägt eine **Referenznummer** aus Bestellcode und
Position, z. B. `T-7K3F9Q-01`, `T-7K3F9Q-02`.

Bezahlt wird auf vier Wegen:

| Zahlart | Ablauf | Ticket kommt |
| --- | --- | --- |
| **PayPal** | direkt über das PayPal-Konto des Vereins | sofort nach der Zahlung |
| **Online** (Stripe, optional) | Karte, Apple Pay, Google Pay, SEPA-Lastschrift, Klarna, also alles, was im Stripe-Dashboard freigeschaltet ist | sofort nach der Zahlung, bei Lastschrift nach dem Geldeingang |
| **Überweisung** | Käufer bekommt Bankdaten und Bestellcode als Verwendungszweck | wenn ein Admin „Zahlung eingegangen“ klickt |
| **Bar** | Käufer zahlt beim Verein und nennt den Bestellcode | wenn ein Admin „Zahlung eingegangen“ klickt |

Kostet eine Bestellung nichts (nur Gratis-Tickets), gibt es die Tickets sofort.

---

## Einrichten (einmalig)

### 1. Datenbank

`supabase-migrations/tickets.sql` im Supabase-Dashboard → SQL Editor ausführen.
Das Skript lässt sich mehrfach ausführen.

### 2. PayPal

1. Auf [developer.paypal.com](https://developer.paypal.com) mit dem
   PayPal-Konto anmelden → **Apps & Credentials**.
2. Oben **Sandbox** wählen (Testmodus) → **Create App** → Typ „Merchant“.
   **Client ID** und **Secret** kopieren.
3. Zum Testen braucht man ein Sandbox-Käuferkonto: **Testing Tools → Sandbox
   Accounts**, dort steht ein „Personal“-Konto mit E-Mail und Passwort. Damit
   meldet man sich im Test bei PayPal an; es fließt kein echtes Geld.
4. Für den Betrieb: oben auf **Live** umschalten, dort eine App anlegen (das
   PayPal-Konto des Vereins muss ein Geschäftskonto sein) und die Live-Werte
   samt `PAYPAL_ENV=live` in Vercel eintragen.

Ein Webhook ist nicht nötig: Der Betrag wird abgebucht, wenn der Käufer von
PayPal zur Ticket-Seite zurückkommt. Schließt er das Fenster vorher, wird
nichts abgebucht und es gibt kein Ticket.

### 2b. Stripe (optional)

1. Konto auf stripe.com anlegen (als Verein). Bis zur Freischaltung läuft alles
   im **Testmodus**.
2. Dashboard → Einstellungen → **Zahlungsmethoden**: PayPal, Apple Pay, Google
   Pay, SEPA-Lastschrift, Klarna usw. einschalten. Der Code gibt keine Zahlarten
   vor, Stripe zeigt an, was hier aktiv ist.
3. Dashboard → Entwickler → **API-Schlüssel**: den geheimen Schlüssel kopieren.
4. Dashboard → Entwickler → **Webhooks** → Endpunkt hinzufügen:
   - URL: `https://www.sygs.de/api/stripe/webhook`
   - Ereignisse: `checkout.session.completed`,
     `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed`, `checkout.session.expired`
   - Das **Signatur-Geheimnis** (`whsec_…`) kopieren.

### 3. Vercel-Umgebungsvariablen

| Variable | Wert |
| --- | --- |
| `PAYPAL_CLIENT_ID` | Client ID der PayPal-App |
| `PAYPAL_CLIENT_SECRET` | Secret der PayPal-App |
| `PAYPAL_ENV` | `sandbox` zum Testen, `live` im Betrieb |
| `STRIPE_SECRET_KEY` | `sk_test_…` zum Testen, später `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` aus Schritt 2.4 |
| `BANK_HOLDER` | Kontoinhaber (Standard: Syrische Gemeinschaft im Saarland e.V.) |
| `BANK_IBAN` | IBAN des Vereinskontos |
| `BANK_BIC` | BIC (optional) |

Fehlen die PayPal-Werte, wird PayPal nicht angeboten. Fehlt
`STRIPE_SECRET_KEY`, wird „Online bezahlen“ nicht angeboten. Fehlt
`BANK_IBAN`, wird Überweisung nicht angeboten. Die Admin-Seite weist darauf hin.

Beim Wechsel von Test auf Live braucht der Live-Modus einen eigenen Webhook mit
eigenem Signatur-Geheimnis.

### 4. Berechtigung

Admin → Benutzer → **Tickets** vergeben. Wer nur am Eingang scannt, braucht
weiterhin nur **Teilnehmer**.

---

## Ticketverkauf für eine Veranstaltung

Admin → **Tickets**, oder in der Veranstaltungsliste auf das Ticket-Symbol.

1. **Ticketarten anlegen**: Name auf Deutsch und Arabisch, Preis (0 = kostenlos),
   Kontingent (leer = unbegrenzt) und Höchstzahl pro Bestellung.
2. **Einstellungen**: „Ticketverkauf anzeigen“ einschalten, Zahlarten wählen,
   optional ein Verkaufsende setzen (sonst endet der Verkauf mit Beginn der
   Veranstaltung).

Danach erscheint auf der Veranstaltungsseite der Bereich **Tickets**.

### Plätze und Reservierungen

Wer bestellt, reserviert die Plätze sofort, damit nicht mehr verkauft wird als
das Kontingent:

- PayPal und Online: 35 Minuten. Danach wird bei PayPal nicht mehr abgebucht.
- Überweisung/Bar: 7 Tage, höchstens bis zum Verkaufsende

Läuft eine Reservierung ab, wird der Platz wieder frei. Kommt das Geld doch noch,
lässt sich auch eine abgelaufene Bestellung mit „Zahlung eingegangen“ bestätigen.

### Bestellungen bearbeiten

In der Liste unten, filterbar nach Status und durchsuchbar nach Code, Name,
E-Mail oder Ticketnummer (`#12`):

- **Zahlung eingegangen**: bei Überweisung und Bar. Die Tickets werden erstellt
  und per Mail verschickt.
- **Mail erneut senden**: Tickets bzw. Zahlungshinweise noch einmal schicken.
- **Stornieren**: Tickets werden ungültig, der Einlass zeigt rot. Bei
  PayPal- und Online-Zahlung wird der Betrag automatisch erstattet.

Bei jeder Bestellung per Überweisung oder Bar geht eine Nachricht an `MAIL_TO`
mit einem direkten Link zur Bestellung.

> **Veranstaltungen mit Bestellungen lassen sich nicht löschen.**
> Sonst verschwänden bezahlte Tickets samt Beleg. Stattdessen den Verkauf
> abschalten.

---

## Am Eingang

Admin → **Einlass**. In der Auswahl stehen die Veranstaltungen mit Ticketverkauf
als „Tickets: …“ neben den Anmeldeformularen. Der Scanner funktioniert wie
gewohnt (siehe `docs/einlass-qr.md`):

| Ergebnis | Bedeutung |
| --- | --- |
| Grün: *Eingelassen* | gültiges Ticket, Check-in gesetzt |
| Gelb: *War schon da* | das Ticket wurde bereits gescannt |
| Rot: *Hat abgesagt* | das Ticket wurde storniert |
| Rot: *Nicht angemeldet* | unbekannter Code oder Ticket für eine andere Veranstaltung |

Ohne Handy: die Referenznummer (`T-7K3F9Q-01`, steht unter dem QR-Code) oder
die Ticketnummer (`#12`) eintippen.

Der QR-Code enthält `https://www.sygs.de/admin/einlass?t=<Ticket-ID>`. Wer ihn
mit der normalen Kamera-App scannt, landet nach dem Login direkt im Einlass,
und die passende Veranstaltung wird automatisch gewählt.

---

## Was der Käufer bekommt

- Nach dem Kauf eine **Ticket-Seite** (`/tickets/<id>?k=<Schlüssel>`) mit allen
  QR-Codes und „Als Bild speichern“. Der Link ist nur mit dem Schlüssel gültig
  und wird nicht von Suchmaschinen erfasst.
- Eine **Mail** mit den QR-Codes als Bilder. Sie lassen sich am Eingang auch
  ohne Netz zeigen.
- Bei Überweisung/Bar zuerst eine Mail mit Bankdaten bzw. Hinweis und
  Bestellcode, die Tickets folgen nach der Bestätigung.

Mails und Seite folgen der Sprache, in der bestellt wurde (Deutsch/Arabisch).

---

## Technik

| Datei | Zweck |
| --- | --- |
| `supabase-migrations/tickets.sql` | Tabellen, `create_ticket_order` (reserviert mit Sperre je Veranstaltung), `issue_tickets` (stellt Tickets einmalig aus) |
| `lib/tickets.ts` | Typen, Preisformat, QR-Adresse |
| `lib/paypal.ts` | PayPal: Zahlung anlegen, abbuchen, erstatten |
| `lib/tickets-server.ts` | Stripe, Ausstellen, Mails |
| `app/api/tickets/order/route.ts` | Bestellung anlegen, zu PayPal bzw. Stripe weiterleiten |
| `app/tickets/vorschau/page.tsx` | Ticket-Vorschau mit Beispieldaten, nur bei `npm run dev` |
| `app/api/stripe/webhook/route.ts` | Zahlungsbestätigung von Stripe |
| `app/tickets/[id]/page.tsx` | Ticket-Seite des Käufers |
| `components/ticket-shop.tsx` | Kaufbereich auf der Veranstaltungsseite |
| `app/admin/tickets/page.tsx` | Verwaltung |
| `app/api/admin/tickets/checkin/route.ts` | Einlass mit Tickets |

Der Preis kommt immer aus der Datenbank, nie aus dem Browser. Kommt der Webhook
verspätet oder gar nicht an (z. B. lokal), fragt die Ticket-Seite bei der
Rückkehr von Stripe selbst nach. Webhook, Rückkehr und Admin können sich
überschneiden: `issue_tickets` stellt trotzdem nur einmal aus, und die Mail geht
nur einmal raus.

Lokal testen (PayPal): Sandbox-Werte und `NEXT_PUBLIC_BASE_URL=http://localhost:3000`
in `.env.local` eintragen, `npm run dev` starten, mit dem Sandbox-Käuferkonto
bezahlen. Das Ticket-Design ohne Kauf: `http://localhost:3000/tickets/vorschau`.

Lokal testen (Stripe): `stripe listen --forward-to localhost:3000/api/stripe/webhook`
(Stripe CLI) und Testkarte `4242 4242 4242 4242`.
