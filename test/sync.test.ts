import { describe, expect, it } from "vitest";
import { defineRegistry, MemoryLocalStore, MemoryRemoteStore, resetTables, SyncEngine, SyncState, syncTables, type LocalRow } from "../src/index.ts";

type Name = "notes" | "scores";

const registry = defineRegistry<Name>([
  { name: "notes", columns: [["id", "id"], ["body", "body"]] },
  {
    name: "scores",
    columns: [["id", "id"], ["points", "points"]],
    merge: (local, remote) => ((remote.points as number) > (local.points as number) ? remote : local),
  },
]);

const row = (id: string, at: string, extra: Record<string, unknown>, dirty = true): LocalRow => ({ id, updatedAt: at, deleted: false, dirty, ...extra });

describe("registry", () => {
  it("rejects duplicates and tables without an id column", () => {
    expect(() => defineRegistry([{ name: "a", columns: [["id", "id"]] }, { name: "a", columns: [["id", "id"]] }])).toThrow(/twice/);
    expect(() => defineRegistry([{ name: "a", columns: [["key", "key"]] }])).toThrow(/id column/);
  });
});

describe("syncTables", () => {
  it("pushes dirty rows once and maps column names", async () => {
    const phone = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await phone.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "hello" }));
    expect(await syncTables(registry, phone, remote)).toEqual({ pulled: 0, pushed: 1 });
    expect(await syncTables(registry, phone, remote)).toEqual({ pulled: 0, pushed: 0 });
    expect(remote.rows.get("notes")?.get("n1")).toMatchObject({ id: "n1", body: "hello", updated_at: "2026-01-01T00:00:00.000Z", deleted: false });
  });

  it("brings a second device up to date and keeps the newer write by default", async () => {
    const a = new MemoryLocalStore<Name>();
    const b = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await a.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "first" }));
    await syncTables(registry, a, remote);
    await syncTables(registry, b, remote);
    expect((await b.get("notes", "n1"))?.body).toBe("first");
    await b.upsert("notes", row("n1", "2026-01-02T00:00:00.000Z", { body: "second" }));
    await a.upsert("notes", row("n1", "2026-01-03T00:00:00.000Z", { body: "third" }));
    await syncTables(registry, b, remote);
    await syncTables(registry, a, remote);
    await syncTables(registry, b, remote);
    expect((await a.get("notes", "n1"))?.body).toBe("third");
    expect((await b.get("notes", "n1"))?.body).toBe("third");
  });

  it("uses a table's own merge rule over timestamps", async () => {
    const a = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await a.upsert("scores", row("s1", "2026-01-05T00:00:00.000Z", { points: 10 }, false));
    await remote.push("scores", [{ id: "s1", points: 3, updated_at: "2026-02-01T00:00:00.000Z" }]);
    expect(await syncTables(registry, a, remote)).toMatchObject({ pulled: 0 });
    expect((await a.get("scores", "s1"))?.points).toBe(10);
  });

  it("carries deletions as tombstones", async () => {
    const a = new MemoryLocalStore<Name>();
    const b = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await a.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "x" }));
    await syncTables(registry, a, remote);
    await syncTables(registry, b, remote);
    await a.upsert("notes", { ...row("n1", "2026-01-02T00:00:00.000Z", { body: "x" }), deleted: true });
    await syncTables(registry, a, remote);
    await syncTables(registry, b, remote);
    expect((await b.get("notes", "n1"))?.deleted).toBe(true);
  });

  it("stops without marking rows clean when the run is no longer current", async () => {
    const a = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await a.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "x" }));
    let current = true;
    const push = remote.push.bind(remote);
    remote.push = async (t, rows) => {
      await push(t, rows);
      current = false;
    };
    await syncTables(registry, a, remote, () => current);
    expect((await a.dirty("notes")).length).toBe(1);
  });

  it("keeps a row dirty when it was edited while its push was in flight", async () => {
    const phone = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    await phone.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "first" }));
    await phone.upsert("notes", row("n2", "2026-01-01T00:00:00.000Z", { body: "untouched" }));

    const push = remote.push.bind(remote);
    remote.push = async (table, rows) => {
      await push(table, rows);
      await phone.upsert("notes", row("n1", "2026-01-01T00:00:05.000Z", { body: "edited" }));
      remote.push = push;
    };

    expect(await syncTables(registry, phone, remote)).toEqual({ pulled: 0, pushed: 2 });
    expect(remote.rows.get("notes")?.get("n1")).toMatchObject({ body: "first" });
    expect((await phone.dirty("notes")).map((dirtyRow) => dirtyRow.id)).toEqual(["n1"]);

    expect(await syncTables(registry, phone, remote)).toEqual({ pulled: 0, pushed: 1 });
    expect(remote.rows.get("notes")?.get("n1")).toMatchObject({ body: "edited" });
    expect(await phone.dirty("notes")).toEqual([]);
  });

  it("resends everything and pulls from scratch after a reset", async () => {
    const a = new MemoryLocalStore<Name>();
    const oldServer = new MemoryRemoteStore<Name>();
    const newServer = new MemoryRemoteStore<Name>();
    await a.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "x" }));
    await a.upsert("scores", row("s1", "2026-01-01T00:00:00.000Z", { points: 1 }));
    await syncTables(registry, a, oldServer);
    await resetTables(registry, a);
    expect(await syncTables(registry, a, newServer)).toEqual({ pulled: 0, pushed: 2 });
    expect(await a.lastPulledAt("notes")).toBeUndefined();
  });
});

describe("SyncEngine", () => {
  it("names each state and ignores a run cut short by going offline", async () => {
    const local = new MemoryLocalStore<Name>();
    const remote = new MemoryRemoteStore<Name>();
    const engine = new SyncEngine<MemoryRemoteStore<Name>>({ syncOnce: (r, c) => syncTables(registry, local, r, c), reset: () => resetTables(registry, local) });
    const seen: SyncState[] = [];
    engine.subscribe((s) => seen.push(s));
    expect(await engine.sync()).toBeNull();
    engine.connect(remote);
    await local.upsert("notes", row("n1", "2026-01-01T00:00:00.000Z", { body: "x" }));
    expect(await engine.sync()).toEqual({ pulled: 0, pushed: 1 });
    engine.setOffline(true);
    expect(await engine.sync()).toBeNull();
    engine.setOffline(false);
    remote.pull = async () => {
      throw new Error("server down");
    };
    expect(await engine.sync()).toBeNull();
    expect(engine.lastError).toBe("server down");
    expect(seen).toEqual([SyncState.SignedOut, SyncState.UpToDate, SyncState.Syncing, SyncState.UpToDate, SyncState.Offline, SyncState.UpToDate, SyncState.Syncing, SyncState.Failed]);
  });
});
