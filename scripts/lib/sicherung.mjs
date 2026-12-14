// Gemeinsame Helfer fuer scripts/backup-all.mjs und scripts/restore-all.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXPORTS = path.join(ROOT, 'exports');
// Dateien aus dem Storage liegen einmal fuer alle Sicherungen hier; jede
// Sicherung merkt sich in dateien.json nur, welche davon zu ihr gehoeren.
export const FILES_DIR = path.join(EXPORTS, 'dateien');

export function loadEnv() {
  const text = ['.env', '.env.local']
    .map((name) => path.join(ROOT, name))
    .filter((file) => fs.existsSync(file))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');
  // Bei doppelten Eintraegen gilt der letzte (.env.local vor .env)
  const pick = (key) => {
    const all = [...text.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))];
    const value = all.length ? all[all.length - 1][1] : '';
    return value.trim().replace(/^["']|["']$/g, '');
  };
  const url = pick('NEXT_PUBLIC_SUPABASE_URL');
  const key = pick('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY fehlen in .env');
  }
  return { url, key };
}

// Alle Tabellen samt Primaerschluessel aus der Schnittstellen-Beschreibung von
// Supabase — so kommen spaeter angelegte Tabellen von selbst in die Sicherung.
export async function listTables(env) {
  const res = await fetch(`${env.url}/rest/v1/`, {
    headers: { apikey: env.key, Authorization: `Bearer ${env.key}` },
  });
  if (!res.ok) throw new Error(`Tabellenliste nicht lesbar (HTTP ${res.status})`);
  const spec = await res.json();
  const tables = Object.entries(spec.definitions || {}).map(([name, def]) => ({
    name,
    primaryKey: Object.entries(def.properties || {})
      .filter(([, prop]) => (prop.description || '').includes('<pk/>'))
      .map(([column]) => column),
    columns: Object.keys(def.properties || {}),
  }));
  if (tables.length === 0) throw new Error('Keine Tabellen gefunden — stimmt der Service-Role-Key?');
  return tables.sort((a, b) => a.name.localeCompare(b.name));
}

// Alle Dateien eines Buckets, Ordner fuer Ordner (Supabase liefert je Abruf
// hoechstens 1000 Eintraege; Ordner haben keine id).
export async function listFiles(supabase, bucket, folder = '') {
  const PAGE = 1000;
  const files = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`Dateiliste ${bucket}/${folder}: ${error.message}`);
    for (const entry of data) {
      const full = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null) {
        files.push(...(await listFiles(supabase, bucket, full)));
      } else if (entry.name !== '.emptyFolderPlaceholder') {
        files.push({
          bucket,
          path: full,
          size: entry.metadata?.size ?? null,
          type: entry.metadata?.mimetype || 'application/octet-stream',
        });
      }
    }
    if (data.length < PAGE) return files;
  }
}

// Ort einer Datei in exports/dateien — oder unter <root>/<bucket>, wenn ein
// anderer Ablageort angegeben ist. Der Pfad stammt aus dem Storage und darf
// nicht aus dem Ordner herausfuehren.
export function localFile(file, root = FILES_DIR) {
  const base = path.join(root, file.bucket);
  const target = path.resolve(base, file.path);
  if (!target.startsWith(base + path.sep)) throw new Error(`Unzulaessiger Dateipfad: ${file.path}`);
  return target;
}

export const formatBytes = (bytes) =>
  bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
