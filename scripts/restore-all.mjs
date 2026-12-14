// Vollsicherung von scripts/backup-all.mjs zurueckspielen.
//
//   npm run restore -- exports/sicherung-<datum>_<uhrzeit>            (Probelauf)
//   npm run restore -- exports/sicherung-<datum>_<uhrzeit> --apply
//
// Ohne --apply passiert nichts in Supabase — der Probelauf zeigt nur, was
// geschrieben wuerde.
//
// Standard: Nur was fehlt, wird angelegt (erkannt am Primaerschluessel bzw. am
// Dateipfad). Was es noch gibt, bleibt, wie es ist; Aenderungen seit der
// Sicherung gehen also nicht verloren. Das passt, wenn etwas geloescht wurde.
//
// Weitere Schalter:
//   --ueberschreiben     auch vorhandene Zeilen und geaenderte Dateien auf den
//                        Stand der Sicherung zuruecksetzen (wenn Inhalte
//                        manipuliert wurden)
//   --tabellen=a,b       nur diese Tabellen
//   --ohne-dateien       nur die Datenbank
//   --ohne-datenbank     nur die Dateien
//
// Nicht abgedeckt: Zeilen und Dateien, die NACH der Sicherung dazugekommen
// sind (auch vom Angreifer angelegte), werden nicht geloescht. Die Tabellen
// selbst muessen existieren — bei einem leeren Projekt zuerst die SQL-Dateien
// aus supabase-migrations/ ausfuehren.

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { loadEnv, listFiles, localFile } from './lib/sicherung.mjs';

const BATCH = 200;
const MAX_PASSES = 6;

async function existingKeys(supabase, table, key, values) {
  const found = new Set();
  for (let i = 0; i < values.length; i += BATCH) {
    const { data, error } = await supabase.from(table).select(key).in(key, values.slice(i, i + BATCH));
    if (error) throw new Error(`${table}: ${error.message}`);
    data.forEach((row) => found.add(row[key]));
  }
  return found;
}

// Schreibt die Zeilen und gibt zurueck, welche (noch) nicht angenommen wurden.
// Scheitert ein Block, etwa weil eine Zeile auf eine noch fehlende verweist,
// werden seine Zeilen einzeln versucht; der Rest kommt im naechsten Durchgang.
async function writeRows(supabase, table, primaryKey, rows, overwrite) {
  const options = { ignoreDuplicates: !overwrite };
  if (primaryKey.length) options.onConflict = primaryKey.join(',');

  const rejected = [];
  let lastError = '';
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { error } = await supabase.from(table).upsert(batch, options);
    if (!error) continue;
    for (const row of batch) {
      const single = await supabase.from(table).upsert([row], options);
      if (single.error) {
        rejected.push(row);
        lastError = single.error.message;
      }
    }
  }
  return { rejected, lastError };
}

async function restoreDatabase(supabase, dir, { apply, overwrite, only }) {
  const file = path.join(dir, 'datenbank.json');
  if (!fs.existsSync(file)) throw new Error(`datenbank.json fehlt in ${dir}`);
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Datenbank-Sicherung vom ${backup.erstellt_am}`);

  let pending = [];
  for (const [name, { primaerschluessel: pk, zeilen: rows }] of Object.entries(backup.tabellen)) {
    if (only && !only.includes(name)) continue;

    let toWrite = rows;
    let info = '';
    if (pk.length === 1) {
      const present = await existingKeys(supabase, name, pk[0], rows.map((r) => r[pk[0]]));
      const missing = rows.filter((r) => !present.has(r[pk[0]]));
      toWrite = overwrite ? rows : missing;
      info = ` · ${present.size} vorhanden · ${missing.length} fehlen`;
    }
    console.log(
      `${name.padEnd(28)} ${String(rows.length).padStart(6)} in der Sicherung${info}` +
        ` -> ${toWrite.length} ${overwrite ? 'schreiben (mit Ueberschreiben)' : 'anlegen'}`,
    );
    if (toWrite.length) pending.push({ name, pk, rows: toWrite });
  }

  if (only) {
    const unknown = only.filter((name) => !(name in backup.tabellen));
    if (unknown.length) throw new Error(`Nicht in der Sicherung: ${unknown.join(', ')}`);
  }
  if (!apply) return true;

  // Die Reihenfolge der Tabellen ergibt sich von selbst: Was wegen eines
  // Verweises noch nicht geht, wird im naechsten Durchgang erneut versucht.
  for (let pass = 1; pending.length && pass <= MAX_PASSES; pass++) {
    const next = [];
    for (const table of pending) {
      const { rejected, lastError } = await writeRows(supabase, table.name, table.pk, table.rows, overwrite);
      if (rejected.length) next.push({ ...table, rows: rejected, lastError });
    }
    const before = pending.reduce((sum, t) => sum + t.rows.length, 0);
    const after = next.reduce((sum, t) => sum + t.rows.length, 0);
    pending = next;
    if (after === before) break; // kein Fortschritt mehr
  }

  for (const table of pending) {
    console.log(`  ! ${table.name}: ${table.rows.length} Zeilen NICHT geschrieben (${table.lastError})`);
  }
  return pending.length === 0;
}

async function restoreFiles(supabase, dir, { apply, overwrite }) {
  const file = path.join(dir, 'dateien.json');
  if (!fs.existsSync(file)) {
    console.log('Dateien: diese Sicherung enthaelt keine Dateien (ohne Dateien erstellt).');
    return true;
  }
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));

  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) throw new Error(`Buckets nicht lesbar: ${error.message}`);
  const haveBucket = new Set(buckets.map((b) => b.id));

  const current = new Map();
  for (const bucket of backup.buckets) {
    if (!haveBucket.has(bucket.id)) {
      console.log(`Bucket "${bucket.id}" fehlt${apply ? ' — wird angelegt' : ''}`);
      if (apply) {
        const created = await supabase.storage.createBucket(bucket.id, { public: bucket.public });
        if (created.error) throw new Error(`Bucket ${bucket.id}: ${created.error.message}`);
      }
      continue;
    }
    for (const f of await listFiles(supabase, bucket.id)) current.set(`${f.bucket}/${f.path}`, f);
  }

  const missing = [];
  const changed = [];
  for (const f of backup.dateien) {
    const now = current.get(`${f.bucket}/${f.path}`);
    if (!now) missing.push(f);
    else if (f.size !== null && now.size !== f.size) changed.push(f);
  }
  const toWrite = overwrite ? [...missing, ...changed] : missing;
  console.log(
    `Dateien: ${backup.dateien.length} in der Sicherung · ${missing.length} fehlen · ${changed.length} geaendert` +
      ` -> ${toWrite.length} hochladen`,
  );
  if (!apply) return true;

  let failed = 0;
  for (const f of toWrite) {
    // Eine entpackte ZIP-Sicherung aus /admin/sicherung bringt ihre Dateien im
    // eigenen Unterordner mit; sonst liegen sie gemeinsam in exports/dateien.
    const bundled = localFile(f, path.join(dir, 'dateien'));
    const source = fs.existsSync(bundled) ? bundled : localFile(f);
    if (!fs.existsSync(source)) {
      console.log(`  ! lokale Kopie fehlt: ${f.bucket}/${f.path}`);
      failed += 1;
      continue;
    }
    const uploaded = await supabase.storage
      .from(f.bucket)
      .upload(f.path, fs.readFileSync(source), { contentType: f.type, cacheControl: '31536000', upsert: true });
    if (uploaded.error) {
      console.log(`  ! nicht hochgeladen: ${f.bucket}/${f.path} (${uploaded.error.message})`);
      failed += 1;
    }
  }
  return failed === 0;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const overwrite = args.includes('--ueberschreiben');
  const onlyArg = args.find((a) => a.startsWith('--tabellen='));
  const only = onlyArg ? onlyArg.slice('--tabellen='.length).split(',').filter(Boolean) : null;
  const target = args.find((a) => !a.startsWith('--'));

  if (!target) {
    console.error('Aufruf: node scripts/restore-all.mjs <exports/sicherung-…> [--ueberschreiben] [--tabellen=a,b] [--ohne-dateien] [--ohne-datenbank] [--apply]');
    process.exit(1);
  }
  const dir = path.resolve(target);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Ordner nicht gefunden: ${dir}`);

  const env = loadEnv();
  const supabase = createClient(env.url, env.key, { auth: { persistSession: false } });
  console.log(`Ziel: ${env.url}\n`);

  let ok = true;
  if (!args.includes('--ohne-datenbank')) ok = (await restoreDatabase(supabase, dir, { apply, overwrite, only })) && ok;
  if (!args.includes('--ohne-dateien') && !only) ok = (await restoreFiles(supabase, dir, { apply, overwrite })) && ok;

  if (!apply) {
    console.log('\nProbelauf — nichts geschrieben. Zum Schreiben denselben Aufruf mit --apply wiederholen.');
    return;
  }
  console.log(ok ? '\nFertig.' : '\nMit Fehlern beendet — siehe Meldungen oben.');
  if (!ok) process.exit(1);
}

main().catch((err) => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
