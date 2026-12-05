export const SyncState = {
  SignedOut: "SignedOut",
  Offline: "Offline",
  Syncing: "Syncing",
  UpToDate: "UpToDate",
  Failed: "Failed",
} as const;
export type SyncState = (typeof SyncState)[keyof typeof SyncState];
