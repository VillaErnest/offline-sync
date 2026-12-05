export type LocalRow = Record<string, unknown> & { id: string; updatedAt: string; deleted: boolean; dirty: boolean };
export type RemoteRow = Record<string, unknown> & { id: string; updated_at: string; deleted?: boolean };

export interface SyncedTable<Name extends string = string> {
  name: Name;
  columns: ReadonlyArray<readonly [local: string, remote: string]>;
  merge?(local: LocalRow, remote: LocalRow): LocalRow;
}

export interface LocalStore<Name extends string = string> {
  lastPulledAt(table: Name): Promise<string | undefined>;
  setLastPulledAt(table: Name, at: string): Promise<void>;
  get(table: Name, id: string): Promise<LocalRow | undefined>;
  upsert(table: Name, row: LocalRow): Promise<void>;
  dirty(table: Name): Promise<LocalRow[]>;
  markClean(table: Name, ids: string[]): Promise<void>;
  markAllDirty(table: Name): Promise<void>;
  forgetPulls(): Promise<void>;
}

export interface RemoteTableStore<Name extends string = string> {
  pull(table: Name, since: string | undefined): Promise<RemoteRow[]>;
  push(table: Name, rows: RemoteRow[]): Promise<void>;
}

export function toRemote(table: SyncedTable, row: LocalRow): RemoteRow {
  const out: Record<string, unknown> = { updated_at: row.updatedAt, deleted: row.deleted };
  for (const [local, remote] of table.columns) out[remote] = row[local];
  return out as RemoteRow;
}

export function toLocal(table: SyncedTable, row: RemoteRow): LocalRow {
  const out: Record<string, unknown> = { updatedAt: new Date(row.updated_at).toISOString(), deleted: Boolean(row.deleted), dirty: false };
  for (const [local, remote] of table.columns) out[local] = row[remote];
  return out as LocalRow;
}
