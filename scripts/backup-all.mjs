// Vollsicherung der Seite: alle Tabellen der Datenbank und alle Dateien aus
// dem Storage (Bilder, Videos, Fotos aus Formularen).
//
//   npm run backup                 (oder: node scripts/backup-all.mjs)
//   npm run backup -- --ohne-dateien
//
// Schreibt nach exports/ (steht in .gitignore, gehoert nicht ins Repo):
//   sicherung-<datum>_<uhrzeit>/datenbank.json  — alle Zeilen aller Tabellen
//   sicherung-<datum>_<uhrzeit>/dateien.json    — Liste der Dateien dieses Stands
//   dateien/<bucket>/…                          — die Dateien selbst, einmal fuer
//                                                 alle Sicherungen; je Lauf werden
//                                                 nur neue Dateien geladen
//
// Liest nur, aendert nichts in Supabase. Zurueckspielen: scripts/restore-all.mjs.
//
// ACHTUNG: Die Sicherung enthaelt personenbezogene Daten und die Passwort-
// Hashes der Benutzer. Nur an einem geschuetzten Ort aufbewahren.

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { ROOT, EXPORTS, loadEnv, listTables, listFiles, localFile, formatBytes } from './lib/sicherung.mjs';

const PAGE = 1000;

// Supabase liefert hoechstens 1000 Zeilen je Abfrage. Sortiert wird nach dem
// Primaerschluessel, damit beim Blaettern keine Zeile doppelt kommt oder fehlt.
async function readAll(supabase, table) {
  const orderBy = table.primaryKey.length ? table.primaryKey : table.columns.slice(0, 1);
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabase.from(table.name).select('*');
    for (const column of orderBy) query = query.order(column, { ascending: true });
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table.name}: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

async function downloadNew(supabase, files) {
  let loaded = 0;
  let bytes = 0;
  let failed = 0;
  for (const file of files) {
    const target = localFile(file);
    if (fs.existsSync(target)) {
      // Vorhandene Kopien bleiben unangetastet — sonst wuerde eine vom
      // Angreifer ausgetauschte Datei die gute Kopie ueberschreiben.
      if (file.size !== null && fs.statSync(target).size !== file.size) {
        console.log(`  ! ${file.bucket}/${file.path}: im Storage geaendert, lokale Kopie bleibt erhalten`);
      }
      continue;
    }
    const { data, error } = await supabase.storage.from(file.bucket).download(file.path);
    if (error) {
      console.log(`  ! nicht geladen: ${file.bucket}/${file.path} (${error.message})`);
      failed += 1;
      continue;
    }
    const buffer = Buffer.from(await data.arrayBuffer());
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buffer);
    loaded += 1;
    bytes += buffer.length;
  }
  return { loaded, bytes, failed };
}

async function main() {
  const withFiles = !process.argv.includes('--ohne-dateien');
  const env = loadEnv();
  const supabase = createClient(env.url, env.key, { auth: { persistSession: false } });

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `_${pad(now.getHours())}${pad(now.getMinutes())}`;
  const dir = path.join(EXPORTS, `sicherung-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });

  // --- Datenbank ---
  const tables = await listTables(env);
  const tabellen = {};
  let total = 0;
  for (const table of tables) {
    const rows = await readAll(supabase, table);
    tabellen[table.name] = { primaerschluessel: table.primaryKey, zeilen: rows };
    total += rows.length;
    console.log(`${table.name.padEnd(28)} ${String(rows.length).padStart(6)} Zeilen`);
  }
  fs.writeFileSync(
    path.join(dir, 'datenbank.json'),
    JSON.stringify({ erstellt_am: now.toISOString(), tabellen }, null, 1),
    'utf8',
  );
  console.log(`Datenbank: ${tables.length} Tabellen, ${total} Zeilen`);

  // --- Dateien ---
  let fileFailures = 0;
  if (withFiles) {
    const { data: buckets, error } = await supabase.storage.listBuckets();
    if (error) throw new Error(`Buckets nicht lesbar: ${error.message}`);

    const files = [];
    for (const bucket of buckets) files.push(...(await listFiles(supabase, bucket.id)));
    const { loaded, bytes, failed } = await downloadNew(supabase, files);
    fileFailures = failed;

    fs.writeFileSync(
      path.join(dir, 'dateien.json'),
      JSON.stringify(
        {
          erstellt_am: now.toISOString(),
          buckets: buckets.map((b) => ({ id: b.id, public: b.public })),
          dateien: files,
        },
        null,
        1,
      ),
      'utf8',
    );
    console.log(
      `Dateien: ${files.length} im Storage, ${loaded} neu geladen (${formatBytes(bytes)})` +
        (failed ? `, ${failed} FEHLGESCHLAGEN` : ''),
    );
  } else {
    console.log('Dateien: uebersprungen (--ohne-dateien)');
  }

  console.log(`\nGesichert in ${path.relative(ROOT, dir)}`);
  console.log('Den Ordner exports/ zusaetzlich ausserhalb dieses Rechners aufbewahren (z. B. verschluesselter USB-Stick).');
  if (fileFailures) process.exit(1);
}

main().catch((err) => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
