export interface Versioned {
  id: string;
  updatedAt: string;
  deleted?: boolean;
}

export function mergeLastWriteWins<T extends Versioned>(local: T | undefined, remote: T | undefined): T | undefined {
  if (!local) return remote;
  if (!remote) return local;
  return Date.parse(remote.updatedAt) > Date.parse(local.updatedAt) ? remote : local;
}
