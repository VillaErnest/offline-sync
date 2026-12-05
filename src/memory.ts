import type { LocalRow, LocalStore, RemoteRow, RemoteTableStore } from "./rows.ts";

export class MemoryLocalStore<Name extends string = string> implements LocalStore<Name> {
  readonly rows = new Map<Name, Map<string, LocalRow>>();
  private readonly pulls = new Map<Name, string>();

  private table(name: Name): Map<string, LocalRow> {
    let t = this.rows.get(name);
    if (!t) this.rows.set(name, (t = new Map()));
    return t;
  }

  async lastPulledAt(table: Name) {
    return this.pulls.get(table);
  }
  async setLastPulledAt(table: Name, at: string) {
    this.pulls.set(table, at);
  }
  async get(table: Name, id: string) {
    const row = this.table(table).get(id);
    return row ? { ...row } : undefined;
  }
  async upsert(table: Name, row: LocalRow) {
    this.table(table).set(row.id, { ...row });
  }
  async dirty(table: Name) {
    return [...this.table(table).values()].filter((r) => r.dirty).map((r) => ({ ...r }));
  }
  async markClean(table: Name, ids: string[]) {
    for (const id of ids) {
      const row = this.table(table).get(id);
      if (row) row.dirty = false;
    }
  }
  async markAllDirty(table: Name) {
    for (const row of this.table(table).values()) row.dirty = true;
  }
  async forgetPulls() {
    this.pulls.clear();
  }
}

export class MemoryRemoteStore<Name extends string = string> implements RemoteTableStore<Name> {
  readonly rows = new Map<Name, Map<string, RemoteRow>>();

  async pull(table: Name, since: string | undefined) {
    return [...(this.rows.get(table)?.values() ?? [])].filter((r) => !since || Date.parse(r.updated_at) > Date.parse(since)).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at)).map((r) => structuredClone(r));
  }
  async push(table: Name, rows: RemoteRow[]) {
    const map = this.rows.get(table) ?? new Map<string, RemoteRow>();
    for (const r of rows) map.set(r.id, structuredClone(r));
    this.rows.set(table, map);
  }
}
