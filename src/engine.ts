import { SyncState } from "./state.ts";
import type { SyncResult } from "./sync.ts";

export interface Syncer<Remote> {
  syncOnce(remote: Remote, isCurrent: () => boolean): Promise<SyncResult>;
  reset(): Promise<void>;
}

export type SyncListener = (state: SyncState, detail?: string) => void;

export class SyncEngine<Remote> {
  private generation = 0;
  private current: SyncState = SyncState.SignedOut;
  private readonly listeners = new Set<SyncListener>();
  private remote: Remote | null = null;
  lastResult: SyncResult | null = null;
  lastError: string | null = null;

  constructor(private readonly syncer: Syncer<Remote>) {}

  get state(): SyncState {
    return this.current;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.current, this.lastError ?? undefined);
    return () => void this.listeners.delete(listener);
  }

  private set(state: SyncState, detail?: string) {
    this.current = state;
    this.listeners.forEach((l) => l(state, detail));
  }

  connect(remote: Remote | null): void {
    this.generation += 1;
    this.remote = remote;
    this.set(remote ? SyncState.UpToDate : SyncState.SignedOut);
  }

  async resetForNewServer(): Promise<void> {
    this.generation += 1;
    await this.syncer.reset();
  }

  setOffline(offline: boolean): void {
    if (!this.remote) return;
    if (offline) {
      this.generation += 1;
      this.set(SyncState.Offline);
    } else if (this.current === SyncState.Offline) this.set(SyncState.UpToDate);
  }

  async sync(): Promise<SyncResult | null> {
    const remote = this.remote;
    if (!remote || this.current === SyncState.Syncing || this.current === SyncState.Offline) return null;
    const generation = ++this.generation;
    this.set(SyncState.Syncing);
    try {
      const result = await this.syncer.syncOnce(remote, () => generation === this.generation);
      if (generation !== this.generation) return null;
      this.lastResult = result;
      this.lastError = null;
      this.set(SyncState.UpToDate);
      return result;
    } catch (error) {
      if (generation !== this.generation) return null;
      this.lastError = error instanceof Error ? error.message : String(error);
      this.set(SyncState.Failed, this.lastError);
      return null;
    }
  }
}
