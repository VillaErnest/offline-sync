import { mergeLastWriteWins } from "./merge.ts";
import { toLocal, toRemote, type LocalRow, type LocalStore, type RemoteTableStore, type SyncedTable } from "./rows.ts";

export interface SyncResult {
  pulled: number;
  pushed: number;
}

export interface SyncRegistry<Name extends string = string> {
  tables: ReadonlyArray<SyncedTable<Name>>;
}

export function defineRegistry<Name extends string>(tables: ReadonlyArray<SyncedTable<Name>>): SyncRegistry<Name> {
  const names = new Set<string>();
  for (const t of tables) {
    if (names.has(t.name)) throw new Error(`table ${t.name} is registered twice`);
    if (!t.columns.some(([local, remote]) => local === "id" && remote === "id")) throw new Error(`table ${t.name} has no id column`);
    names.add(t.name);
  }
  return { tables };
}

export async function syncTables<Name extends string>(registry: SyncRegistry<Name>, local: LocalStore<Name>, remote: RemoteTableStore<Name>, isCurrent: () => boolean = () => true): Promise<SyncResult> {
  let pulled = 0;
  let pushed = 0;
  for (const table of registry.tables) {
    const since = await local.lastPulledAt(table.name);
    const incoming = await remote.pull(table.name, since);
    if (!isCurrent()) return { pulled, pushed };
    let newest = since;
    for (const remoteRow of incoming) {
      const theirs = toLocal(table, remoteRow);
      const mine = await local.get(table.name, theirs.id);
      const winner = mine ? (table.merge ? table.merge(mine, theirs) : mergeLastWriteWins(mine, theirs)!) : theirs;
      if (winner === theirs) {
        await local.upsert(table.name, theirs);
        pulled += 1;
      }
      if (!newest || Date.parse(theirs.updatedAt) > Date.parse(newest)) newest = theirs.updatedAt;
    }
    if (newest && newest !== since) await local.setLastPulledAt(table.name, newest);
    const dirty = await local.dirty(table.name);
    if (dirty.length > 0) {
      await remote.push(table.name, dirty.map((row) => toRemote(table, row)));
      if (!isCurrent()) return { pulled, pushed };
      await local.markClean(table.name, await idsUnchangedSincePush(local, table.name, dirty));
      pushed += dirty.length;
    }
  }
  return { pulled, pushed };
}

export async function resetTables<Name extends string>(registry: SyncRegistry<Name>, local: LocalStore<Name>): Promise<void> {
  for (const table of registry.tables) await local.markAllDirty(table.name);
  await local.forgetPulls();
}

async function idsUnchangedSincePush<Name extends string>(local: LocalStore<Name>, table: Name, pushedRows: LocalRow[]): Promise<string[]> {
  const pushedUpdatedAtById = new Map<string, string>();
  for (const pushedRow of pushedRows) pushedUpdatedAtById.set(pushedRow.id, pushedRow.updatedAt);

  const stillDirtyRows = await local.dirty(table);
  const unchangedIds: string[] = [];
  for (const dirtyRow of stillDirtyRows) {
    if (pushedUpdatedAtById.get(dirtyRow.id) === dirtyRow.updatedAt) unchangedIds.push(dirtyRow.id);
  }

  return unchangedIds;
}
