# offline-sync

Offline-first sync for apps that keep a local SQL database on each device and a shared backend. Each device writes
locally first and marks the row dirty; a sync pulls what changed since its last cursor, merges row by row, then pushes
its dirty rows. Works the same with no network for days.

Extracted from Novel Reader, a personal reader app, where it runs on an iPhone and a desktop sharing one backend.

## The synced-row convention

Every synced table has a text `id` (made on the device, for example a UUID), `updatedAt` (ISO time of the last local
write), `deleted` (a tombstone, never a hard delete) and `dirty` (set on every local write, cleared after a push). The
remote copy has the same columns with `updated_at` and `deleted`; `dirty` never leaves the device.

## Pieces

- `defineRegistry([{ name, columns, merge? }])`: the tables to sync, in order, each with its local and remote column
  names and an optional merge rule. The default rule is last write wins on `updatedAt`. A table can supply its own,
  for example reading progress where the further chapter wins whatever the timestamps say.
- `LocalStore`: how the engine reads and writes your database (get, upsert, dirty rows, mark clean, pull cursors).
  `MemoryLocalStore` is a reference implementation; an app on Drizzle or another SQL layer adapts its tables in a few lines.
- `RemoteTableStore`: pull rows changed after a cursor, push rows. `SupabaseTableRemote` (from
  `offline-sync/supabase`) pages pulls by `updated_at, id` and upserts pushes in chunks;
  `MemoryRemoteStore` is for tests. Pass `conflictTarget: "user_id,id"` when rows are keyed per user, which they should be: ids made on
  the device (or derived from content) can repeat between accounts.
- `syncTables(registry, local, remote, isCurrent?)`: one pass over every table. `resetTables` marks every row dirty
  and forgets the cursors, for switching to a new server or account.
- `SyncEngine`: owns the named `SyncState` (`SignedOut`, `Offline`, `Syncing`, `UpToDate`, `Failed`), one run at a
  time, and a generation counter, so a run that was overtaken by a reconnect, sign-out or going offline never writes
  its result.

## Design notes

- The pull cursor is the newest `updated_at` seen per table, so a pull asks only for later rows. Rows with the same
  timestamp sort by id, so paging never skips any.
- Pull before push: a local row that loses its merge is overwritten before it could be pushed, and a local row that
  wins stays dirty and goes up in the same pass.
- Merges compare whole rows. There is no field-level merge; split a table when two fields change independently.
- Backend rules (who can read which row) are the backend's job. With Supabase, use owner-only row level security and
  a `user_id default auth.uid()` column that the client never sends, with `primary key (user_id, id)`.
- Clocks: last write wins trusts device clocks. A device with a clock far ahead wins every conflict until time
  catches up; use a custom merge where that would hurt.

## Example

`pnpm example` runs `examples/two-devices.ts`: a laptop and a phone edit the same
row offline and converge on the later edit.

## Install

Not on npm. Install a tagged release from GitHub, for example with pnpm:

```sh
pnpm add https://github.com/VillaErnest/offline-sync/releases/download/v0.1.0/offline-sync-0.1.0.tgz
```

Each release attaches the packed package (compiled JavaScript and type declarations) built by CI from that tag.

## Licence

MIT, see `LICENSE`.
