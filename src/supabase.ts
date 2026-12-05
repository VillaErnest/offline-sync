import type { SupabaseClient } from "@supabase/supabase-js";
import type { RemoteRow, RemoteTableStore } from "./rows.ts";

export interface SupabaseTableOptions {
  pageSize?: number;
  pushChunk?: number;
  conflictTarget?: string;
}

export class SupabaseTableRemote<Name extends string = string> implements RemoteTableStore<Name> {
  private readonly pageSize: number;
  private readonly pushChunk: number;
  private readonly conflictTarget: string;

  constructor(
    protected readonly client: SupabaseClient,
    options: SupabaseTableOptions = {},
  ) {
    this.pageSize = options.pageSize ?? 1000;
    this.pushChunk = options.pushChunk ?? 500;
    this.conflictTarget = options.conflictTarget ?? "id";
  }

  async pull(table: Name, since: string | undefined): Promise<RemoteRow[]> {
    const rows: RemoteRow[] = [];
    for (let from = 0; ; from += this.pageSize) {
      let query = this.client.from(table).select("*").order("updated_at", { ascending: true }).order("id", { ascending: true }).range(from, from + this.pageSize - 1);
      if (since) query = query.gt("updated_at", since);
      const { data, error } = await query;
      if (error) throw new Error(`${table}: ${error.message}`);
      rows.push(...((data ?? []) as RemoteRow[]));
      if (!data || data.length < this.pageSize) return rows;
    }
  }

  async push(table: Name, rows: RemoteRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i += this.pushChunk) {
      const { error } = await this.client.from(table).upsert(rows.slice(i, i + this.pushChunk), { onConflict: this.conflictTarget });
      if (error) throw new Error(`${table}: ${error.message}`);
    }
  }
}
