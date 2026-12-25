import type { ErpState } from '../types/erp';
import { computeBusinessStateHash, computeSectionHashes } from './firestoreSync';
import {
  mergeRemoteWithOfflineLocal,
  type IdRenameEntry,
  type PendingSyncOperation,
} from './offlineSyncQueue';

export const MAX_RESTORE_RETRY_ATTEMPTS = 3;
export const RESTORE_BACKOFF_BASE_MS = 5_000;
export const RESTORE_BACKOFF_MAX_MS = 30_000;

/**
 * Bounded exponential backoff for failed restore uploads (and reconnect retries).
 * Strictly returns `null` once `attempt >= MAX_RESTORE_RETRY_ATTEMPTS` so retries
 * can never loop forever.
 */
export function computeBoundedRestoreBackoffMs(
  attempt: number,
  jitterMs = 0
): number | null {
  if (attempt < 0 || attempt >= MAX_RESTORE_RETRY_ATTEMPTS) {
    return null;
  }
  const safeJitter = Math.max(0, Math.min(1_500, Math.floor(jitterMs)));
  return Math.min(RESTORE_BACKOFF_MAX_MS, RESTORE_BACKOFF_BASE_MS * Math.pow(2, attempt)) + safeJitter;
}

export interface ListenerGuardController {
  attach: (uid: string, subscribe: () => () => void) => boolean;
  detach: () => void;
  isAttached: () => boolean;
  getAttachedUid: () => string | null;
}

/**
 * Ensures at most ONE live snapshot listener is ever attached per signed-in user.
 * Duplicate attach calls for the same user are strictly ignored; switching users
 * or logging out cleanly unsubscribes the previous listener.
 */
export function createSingleListenerGuard(): ListenerGuardController {
  let attachedUid: string | null = null;
  let unsubscribeFn: (() => void) | null = null;

  return {
    attach(uid: string, subscribe: () => () => void): boolean {
      if (!uid) return false;
      if (attachedUid === uid && unsubscribeFn !== null) {
        return false;
      }
      if (unsubscribeFn !== null) {
        const prev = unsubscribeFn;
        unsubscribeFn = null;
        attachedUid = null;
        prev();
      }
      attachedUid = uid;
      unsubscribeFn = subscribe();
      return true;
    },
    detach(): void {
      if (unsubscribeFn !== null) {
        const prev = unsubscribeFn;
        unsubscribeFn = null;
        attachedUid = null;
        prev();
      } else {
        attachedUid = null;
      }
    },
    isAttached(): boolean {
      return unsubscribeFn !== null;
    },
    getAttachedUid(): string | null {
      return attachedUid;
    },
  };
}

export type IncomingSnapshotDecision =
  | {
      action: 'ignore-unconfirmed';
      hydrateInitialCache: boolean;
    }
  | {
      action: 'ignore-stale';
    }
  | {
      action: 'defer-in-flight';
    }
  | {
      action: 'merge-with-local';
      mergedState: ErpState;
      mergedHash: string;
      mergedSectionHashes: Record<string, string>;
      alreadyMatchesRemote: boolean;
      idRenames: IdRenameEntry[];
    }
  | {
      action: 'apply-remote';
      shouldReplaceState: boolean;
    };

/**
 * Determines how to reconcile an incoming Firestore snapshot with local state.
 * - Never replaces unsaved local edits with server data: merges them using
 *   `mergeRemoteWithOfflineLocal`.
 * - Defers merging while a write transaction is actively in flight (the active
 *   transaction handles `stale-revision` or confirms first).
 * - Rejects stale server snapshots whose revision or timestamp is older than local.
 */
export function reconcileIncomingSnapshot(params: {
  localState: ErpState;
  localBusinessJson: string;
  remoteState: ErpState;
  remoteBusinessJson: string;
  remoteSectionHashes: Record<string, string>;
  remoteSyncRevision: number;
  remoteUpdatedAtMs?: number;
  baselineSectionHashes: Record<string, string>;
  pendingOps: PendingSyncOperation[];
  syncedRevision: number;
  localEditBaseRevision: number;
  lastLocalEditAtMs: number;
  lastSyncedJson: string;
  fromCache: boolean;
  hasPendingWrites: boolean;
  isFlushingInFlight: boolean;
  hasAnyPendingLocal: boolean;
}): IncomingSnapshotDecision {
  const {
    localState,
    localBusinessJson,
    remoteState,
    remoteBusinessJson,
    remoteSectionHashes,
    remoteSyncRevision,
    remoteUpdatedAtMs = 0,
    baselineSectionHashes,
    pendingOps,
    syncedRevision,
    localEditBaseRevision,
    lastLocalEditAtMs,
    lastSyncedJson,
    fromCache,
    hasPendingWrites,
    isFlushingInFlight,
    hasAnyPendingLocal,
  } = params;

  const isServerConfirmed = !fromCache && !hasPendingWrites;
  if (!isServerConfirmed) {
    return {
      action: 'ignore-unconfirmed',
      hydrateInitialCache: !lastSyncedJson && !hasAnyPendingLocal,
    };
  }

  if (isFlushingInFlight) {
    return { action: 'defer-in-flight' };
  }

  if (hasAnyPendingLocal) {
    // If local state already matches confirmed remote, let caller clear stuck pending state
    if (localBusinessJson === remoteBusinessJson) {
      return {
        action: 'merge-with-local',
        mergedState: localState,
        mergedHash: localBusinessJson,
        mergedSectionHashes: remoteSectionHashes,
        alreadyMatchesRemote: true,
        idRenames: [],
      };
    }

    // If incoming remote is strictly older than our edit baseline, ignore so we don't roll back
    if (
      remoteSyncRevision < syncedRevision ||
      (localEditBaseRevision > 0 && remoteSyncRevision < localEditBaseRevision)
    ) {
      return { action: 'ignore-stale' };
    }

    // Merge incoming server data WITH unsaved local edits — never replace them!
    const merged = mergeRemoteWithOfflineLocal({
      remoteState,
      remoteSectionHashes,
      localState,
      baselineSectionHashes,
      pendingOps,
    });
    const mergedHash = computeBusinessStateHash(merged.mergedState);
    const mergedSectionHashes = computeSectionHashes(merged.mergedState);

    return {
      action: 'merge-with-local',
      mergedState: merged.mergedState,
      mergedHash,
      mergedSectionHashes,
      alreadyMatchesRemote: mergedHash === remoteBusinessJson,
      idRenames: merged.idRenames,
    };
  }

  const isStaleRevision =
    remoteSyncRevision < syncedRevision ||
    (localEditBaseRevision > 0 && remoteSyncRevision < localEditBaseRevision);
  const isStaleTimestamp =
    lastLocalEditAtMs > 0 && remoteUpdatedAtMs > 0 && remoteUpdatedAtMs < lastLocalEditAtMs;

  if (isStaleRevision || isStaleTimestamp) {
    return { action: 'ignore-stale' };
  }

  return {
    action: 'apply-remote',
    shouldReplaceState: localBusinessJson !== remoteBusinessJson,
  };
}

export interface ReconnectPlan {
  shouldStartStartupSync: boolean;
  shouldFlushPending: boolean;
  shouldRetryRestoreUpload: boolean;
  shouldAttachListener: boolean;
}

/**
 * Decides what actions to trigger when the browser comes back online.
 */
export function planReconnectActions(params: {
  hasLastSyncedJson: boolean;
  hasListenerAttached: boolean;
  hasPendingEdits: boolean;
  hasFailedRestoreUpload: boolean;
  isQuotaExhausted: boolean;
  isFlushing: boolean;
}): ReconnectPlan {
  if (params.isQuotaExhausted) {
    return {
      shouldStartStartupSync: false,
      shouldFlushPending: false,
      shouldRetryRestoreUpload: false,
      shouldAttachListener: false,
    };
  }

  const shouldStartStartupSync = !params.hasLastSyncedJson;
  const shouldRetryRestoreUpload =
    !shouldStartStartupSync && params.hasFailedRestoreUpload && !params.isFlushing;
  const shouldFlushPending =
    !shouldStartStartupSync &&
    !shouldRetryRestoreUpload &&
    params.hasPendingEdits &&
    !params.isFlushing;
  const shouldAttachListener = !shouldStartStartupSync && !params.hasListenerAttached;

  return {
    shouldStartStartupSync,
    shouldFlushPending,
    shouldRetryRestoreUpload,
    shouldAttachListener,
  };
}

/**
 * Determines whether a write that just resolved on the server can clear pending flags &
 * outbox, or whether a second edit arrived during the save and requires a follow-up flush.
 */
export function evaluatePostWritePendingStatus(params: {
  writeGeneration: number;
  currentGeneration: number;
  confirmedBusinessJson: string;
  latestLocalBusinessJson: string;
  hasActiveDebounceTimer: boolean;
  isDebouncePending: boolean;
  pendingFollowupFlush: boolean;
}): {
  hasNewerMidFlightEdits: boolean;
  shouldClearOutboxAndPending: boolean;
  shouldScheduleFollowupFlush: boolean;
} {
  const hasNewerMidFlightEdits =
    params.currentGeneration > params.writeGeneration ||
    params.hasActiveDebounceTimer ||
    params.isDebouncePending ||
    params.latestLocalBusinessJson !== params.confirmedBusinessJson ||
    params.pendingFollowupFlush;

  return {
    hasNewerMidFlightEdits,
    shouldClearOutboxAndPending: !hasNewerMidFlightEdits,
    shouldScheduleFollowupFlush: hasNewerMidFlightEdits,
  };
}

/**
 * Pure guard for Requirement 7 (`applyRemoteSnapshot` merge-with-local).
 * Schedules exactly ONE debounced upload when a merge leaves unsaved local edits
 * (or unsynced audit entries), and never schedules another timer if one is already
 * queued, a write is in flight, quota is exhausted, or the browser is offline.
 */
export function shouldScheduleMergeUpload(params: {
  alreadyMatchesRemote: boolean;
  hasPendingAuditEvents?: boolean;
  hasActiveDebounceTimer: boolean;
  isFlushingInFlight: boolean;
  isQuotaExhausted: boolean;
  isOnline: boolean;
  hasBackoffTimer: boolean;
}): boolean {
  const needsUpload = !params.alreadyMatchesRemote || Boolean(params.hasPendingAuditEvents);
  if (!needsUpload) return false;
  if (params.isQuotaExhausted || !params.isOnline) return false;
  if (params.isFlushingInFlight || params.hasActiveDebounceTimer || params.hasBackoffTimer) {
    return false;
  }
  return true;
}

/**
 * Determines whether a stuck "Pending" state can be safely cleared because local data
 * equals confirmed server data and nothing is actively in flight or debounced.
 */
export function canClearStuckPendingState(params: {
  localBusinessJson: string;
  lastSyncedJson: string;
  serverConfirmedOnce: boolean;
  lastSnapshotFromCache: boolean;
  isFlushingInFlight: boolean;
  hasActiveDebounceTimer: boolean;
  isDebouncePending: boolean;
  pendingFollowupFlush: boolean;
  hasPendingAuditEvents?: boolean;
}): boolean {
  if (!params.lastSyncedJson || !params.serverConfirmedOnce || params.lastSnapshotFromCache) {
    return false;
  }
  if (
    params.isFlushingInFlight ||
    params.hasActiveDebounceTimer ||
    params.isDebouncePending ||
    params.pendingFollowupFlush ||
    params.hasPendingAuditEvents
  ) {
    return false;
  }
  return params.localBusinessJson === params.lastSyncedJson;
}
