import { defineRegistry, MemoryLocalStore, MemoryRemoteStore, syncTables } from "../src/index.ts";

type Table = "todos";
const registry = defineRegistry<Table>([{ name: "todos", columns: [["id", "id"], ["title", "title"], ["done", "done"]] }]);

const server = new MemoryRemoteStore<Table>();
const laptop = new MemoryLocalStore<Table>();
const phone = new MemoryLocalStore<Table>();

const stamp = (minute: number) => new Date(Date.UTC(2026, 0, 1, 9, minute)).toISOString();

await laptop.upsert("todos", { id: "t1", title: "Buy tea", done: false, updatedAt: stamp(0), deleted: false, dirty: true });
console.log("laptop sync", await syncTables(registry, laptop, server));
console.log("phone sync", await syncTables(registry, phone, server));

await phone.upsert("todos", { id: "t1", title: "Buy tea", done: true, updatedAt: stamp(5), deleted: false, dirty: true });
await laptop.upsert("todos", { id: "t1", title: "Buy green tea", done: false, updatedAt: stamp(3), deleted: false, dirty: true });
console.log("laptop offline edit at 09:03, phone offline edit at 09:05");
console.log("laptop sync", await syncTables(registry, laptop, server));
console.log("phone sync", await syncTables(registry, phone, server));
console.log("laptop sync", await syncTables(registry, laptop, server));

console.log("laptop has", await laptop.get("todos", "t1"));
console.log("phone has", await phone.get("todos", "t1"));
