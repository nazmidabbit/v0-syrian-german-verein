import type { SupabaseClient } from '@supabase/supabase-js';

// Vollsicherung fuer den Knopf im Admin-Bereich (/admin/sicherung). Gleiches
// Format wie scripts/backup-all.mjs, damit scripts/restore-all.mjs beide
// zurueckspielen kann.

const PAGE = 1000;

interface TableInfo {
  name: string;
  primaryKey: string[];
  columns: string[];
}

export interface BackupFile {
  bucket: string;
  path: string;
  size: number | null;
  type: string;
  // Adresse, von der der Browser die Datei direkt aus dem Storage laedt
  url: string;
}

export interface BackupData {
  erstellt_am: string;
  tabellen: Record<string, { primaerschluessel: string[]; zeilen: unknown[] }>;
  buckets: { id: string; public: boolean }[];
  dateien: BackupFile[];
}

// Alle Tabellen samt Primaerschluessel aus der Schnittstellen-Beschreibung von
// Supabase — spaeter angelegte Tabellen kommen so von selbst dazu.
export async function listTables(): Promise<TableInfo[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const res = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Tabellenliste nicht lesbar (HTTP ${res.status})`);

  const spec = (await res.json()) as {
    definitions?: Record<string, { properties?: Record<string, { description?: string }> }>;
  };
  const tables = Object.entries(spec.definitions || {}).map(([name, def]) => ({
    name,
    primaryKey: Object.entries(def.properties || {})
      .filter(([, prop]) => (prop.description || '').includes('<pk/>'))
      .map(([column]) => column),
    columns: Object.keys(def.properties || {}),
  }));
  if (tables.length === 0) throw new Error('Keine Tabellen gefunden');
  return tables.sort((a, b) => a.name.localeCompare(b.name));
}

// Sortiert nach dem Primaerschluessel, damit beim Blaettern nichts doppelt
// kommt oder fehlt (Supabase liefert hoechstens 1000 Zeilen je Abfrage).
async function readAll(supabase: SupabaseClient, table: TableInfo): Promise<unknown[]> {
  const orderBy = table.primaryKey.length ? table.primaryKey : table.columns.slice(0, 1);
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabase.from(table.name).select('*');
    for (const column of orderBy) query = query.order(column, { ascending: true });
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table.name}: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function listFiles(
  supabase: SupabaseClient,
  bucket: string,
  folder = '',
): Promise<Omit<BackupFile, 'url'>[]> {
  const files: Omit<BackupFile, 'url'>[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`Dateiliste ${bucket}/${folder}: ${error.message}`);
    for (const entry of data || []) {
      const full = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null) {
        // Ordner haben keine id
        files.push(...(await listFiles(supabase, bucket, full)));
      } else if (entry.name !== '.emptyFolderPlaceholder') {
        files.push({
          bucket,
          path: full,
          size: typeof entry.metadata?.size === 'number' ? entry.metadata.size : null,
          type: entry.metadata?.mimetype || 'application/octet-stream',
        });
      }
    }
    if (!data || data.length < PAGE) return files;
  }
}

export async function collectBackup(supabase: SupabaseClient): Promise<BackupData> {
  const tabellen: BackupData['tabellen'] = {};
  for (const table of await listTables()) {
    tabellen[table.name] = { primaerschluessel: table.primaryKey, zeilen: await readAll(supabase, table) };
  }

  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) throw new Error(`Buckets nicht lesbar: ${error.message}`);

  const dateien: BackupFile[] = [];
  for (const bucket of buckets || []) {
    for (const file of await listFiles(supabase, bucket.id)) {
      let url = supabase.storage.from(bucket.id).getPublicUrl(file.path).data.publicUrl;
      if (!bucket.public) {
        // Nicht oeffentliche Buckets: fuer eine Stunde gueltiger Link
        const signed = await supabase.storage.from(bucket.id).createSignedUrl(file.path, 3600);
        if (signed.error || !signed.data) throw new Error(`Link fuer ${bucket.id}/${file.path} fehlt`);
        url = signed.data.signedUrl;
      }
      dateien.push({ ...file, url });
    }
  }

  return {
    erstellt_am: new Date().toISOString(),
    tabellen,
    buckets: (buckets || []).map((b) => ({ id: b.id, public: b.public })),
    dateien,
  };
}
