# offline-sync

Offline-first row sync for apps that keep a local SQL database on each device and a shared backend. Each device writes
locally first and marks the row dirty. A sync pass pulls the rows changed since the device's last cursor, merges them
row by row, then pushes the device's dirty rows. A device with no network keeps writing locally, and its dirty rows go
up at its next sync.

Extracted from Novel Reader, a reader app, where it syncs a phone and a desktop through one backend.

## Status

Version 0.1.0, the first release (December 2026). It is a small TypeScript library with no runtime dependencies.
`@supabase/supabase-js` is an optional peer dependency, needed only for the `offline-sync/supabase` entry point.

## Install

Not on npm. Install a tagged release from GitHub, for example with pnpm:

```sh
pnpm add https://github.com/VillaErnest/offline-sync/releases/download/v0.1.0/offline-sync-0.1.0.tgz
```

The release has the packed package attached: compiled JavaScript and type declarations.

## The synced-row convention

Every synced table has a text `id` (made on the device, for example a UUID), `updatedAt` (ISO time of the last local
write), `deleted` (a tombstone, never a hard delete) and `dirty` (set on every local write, cleared after a push). The
remote copy has the same columns with `updated_at` and `deleted`; `dirty` never leaves the device.

## Pieces

- `defineRegistry([{ name, columns, merge? }])`: the tables to sync, in order, each with its local and remote column
  names and an optional merge rule. It rejects a table registered twice and a table with no `id` column.
- `LocalStore`: how the engine reads and writes your database (get, upsert, dirty rows, mark clean, pull cursors).
  `MemoryLocalStore` is a reference implementation; an app on Drizzle or another SQL layer writes its own.
- `RemoteTableStore`: pull rows changed after a cursor, push rows. `SupabaseTableRemote` (from
  `offline-sync/supabase`) pulls ordered by `updated_at` then `id`, in offset pages of `pageSize` rows (default 1000),
  and upserts pushes in chunks of `pushChunk` rows (default 500). `MemoryRemoteStore` is for tests. Pass
  `conflictTarget: "user_id,id"` when rows are keyed per user, which they should be: ids made on the device (or derived
  from content) can repeat between accounts. The default conflict target is `id`.
- `syncTables(registry, local, remote, isCurrent?)`: one pass over every table, returning `{ pulled, pushed }`.
  `resetTables` marks every row dirty and forgets the cursors, for switching to a new server or account.
- `SyncEngine`: owns the named `SyncState` (`SignedOut`, `Offline`, `Syncing`, `UpToDate`, `Failed`), allows one run at
  a time, and keeps a generation counter that `connect`, `setOffline(true)`, `resetForNewServer` and each `sync` advance.
  The app gives it a `Syncer` with `syncOnce` (usually a call to `syncTables`) and `reset` (usually `resetTables`).

```ts
import { defineRegistry, MemoryLocalStore, MemoryRemoteStore, syncTables } from "offline-sync";

type Table = "todos";
const registry = defineRegistry<Table>([{ name: "todos", columns: [["id", "id"], ["title", "title"], ["done", "done"]] }]);

const local = new MemoryLocalStore<Table>();
const remote = new MemoryRemoteStore<Table>();

await local.upsert("todos", { id: "t1", title: "Buy tea", done: false, updatedAt: new Date().toISOString(), deleted: false, dirty: true });
const result = await syncTables(registry, local, remote);
```

## How one sync pass behaves

`syncTables` handles the tables one after another, in registry order. For each table:

1. It reads the table's cursor with `lastPulledAt` and pulls the remote rows whose `updated_at` is later than the
   cursor, or every row when there is no cursor yet.
2. Each pulled row is converted to the local shape and marked clean. When the device has no row with that id, the
   pulled row is written. When it has one, the merge rule runs, and the pulled row is written only if the rule returns
   that same object. Any other result, a copy or a newly combined row included, leaves the local row as it was, dirty
   flag included.
3. The cursor moves to the newest `updated_at` among the pulled rows.
4. The dirty rows are read and pushed. After the push the dirty rows are read once more, and `markClean` gets only the
   ids whose `updatedAt` still equals the value that was pushed. A row whose `updatedAt` changed while the push was
   under way keeps its dirty flag and goes up in the next pass. The check compares `updatedAt` and nothing else: a row
   written again during the push with the same `updatedAt` is marked clean, and so is a row written between the second
   read and `markClean`. Such a write is not pushed until the row is written again or `resetTables` marks every row
   dirty. This second read is in the source after 0.1.0; the 0.1.0 tarball passes every pushed id to `markClean`.

In the result, `pulled` counts the rows written locally and `pushed` counts the dirty rows sent.

## Design notes

- The cursor is a device time. `updated_at` on the backend is the `updatedAt` the writing device set, not the time the
  row arrived, and a pull returns only rows whose `updated_at` is later than the cursor.
- Pull before push: a local row that loses its merge is overwritten before it could be pushed. A local row that wins is
  left untouched, so it goes up in the same pass when it was already dirty.
- A merge rule must return one of the two row objects it was given. The default is last write wins on `updatedAt`,
  and it keeps the local row when the two times are equal. A table can supply its own rule, for example reading
  progress where the further chapter wins whatever the timestamps say.
- Merges compare whole rows. There is no field-level merge; split a table when two fields change independently.
- Deletes travel as rows with `deleted` set, and merge like any other write.
- Overtaken runs: `syncTables` calls `isCurrent` after each pull and after each push. When it returns false the pass
  stops there, and rows from a push that had just been sent stay dirty. `SyncEngine` ignores the outcome of an
  overtaken run: the state, `lastResult` and `lastError` do not change.
- `SyncEngine.sync` returns `null` without running when there is no remote, when a run is in progress, or when the
  engine is offline. A run that throws ends in `Failed` with the error message in `lastError`.
- Backend rules (who can read which row) are the backend's job. With Supabase, use owner-only row level security and
  a `user_id default auth.uid()` column that the client never sends, with `primary key (user_id, id)`.
- Clocks: last write wins trusts device clocks. A device with a clock far ahead wins every conflict until time
  catches up; use a custom merge where that would hurt.

## Development

Needs Node and pnpm (the version is pinned in `package.json`). From a clone of this repo:

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm example
```

- `pnpm typecheck` runs `tsc` over `src`, `test` and `examples` without emitting.
- `pnpm test` runs the Vitest suite in `test/sync.test.ts`, which uses the two memory stores and needs no network.
- `pnpm build` compiles `src` to `dist/` with `tsconfig.build.json`. `dist/` is generated and not committed.
- `pnpm example` runs `examples/two-devices.ts`: a laptop and a phone edit the same row offline and converge on the
  later edit. It imports from `src`, so it runs from a clone, not from an installed package.
- `pnpm pack` produces the release tarball after a build.

`.github/workflows/ci.yml` defines the same steps (install, typecheck, test, build, pack) for pushes to `main` and
pull requests, with a release step for `v*` tags.

## Codebase map

The library is eight files under `src`. A good reading order is the order below.

| File | What it holds |
| --- | --- |
| `src/rows.ts` | The `LocalRow` and `RemoteRow` shapes, the `SyncedTable`, `LocalStore` and `RemoteTableStore` interfaces, and `toRemote` and `toLocal`, which rename columns between the two shapes. |
| `src/merge.ts` | `mergeLastWriteWins`, the default merge rule. |
| `src/sync.ts` | `defineRegistry`, `syncTables` (the pull, merge and push pass) and `resetTables`. |
| `src/state.ts` | The `SyncState` names. |
| `src/engine.ts` | `SyncEngine`: state, listeners, the generation counter, and `connect`, `setOffline`, `sync` and `resetForNewServer`. |
| `src/memory.ts` | `MemoryLocalStore` and `MemoryRemoteStore`, in-memory stores for tests and examples. |
| `src/supabase.ts` | `SupabaseTableRemote`, the Supabase implementation of `RemoteTableStore`. Exported separately as `offline-sync/supabase`. |
| `src/index.ts` | Re-exports everything except the Supabase adapter. |

Outside `src`: `test/sync.test.ts` covers the registry checks, a pass between two devices, a custom merge rule,
tombstones, an overtaken run, an edit made during a push, a reset, and the engine states. `examples/two-devices.ts` is
the runnable walk-through.

How a run flows: the app calls `SyncEngine.sync`, which moves to `Syncing` and calls the app's `syncOnce`. That calls
`syncTables`, which talks to the app's `LocalStore` and a `RemoteTableStore` table by table. The engine then moves to
`UpToDate` or `Failed` and notifies its listeners.

The library stores nothing itself. Rows, dirty flags and pull cursors live in the app's database behind `LocalStore`,
and the shared copy lives behind `RemoteTableStore`.

## Licence

MIT, see `LICENSE`.
