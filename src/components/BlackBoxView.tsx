import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { Download, Loader2, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { BlackBoxEvent, ErpState } from '../types/erp';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import {
  fetchLegacyBlackBoxChunk,
  fetchRinseAuditPage,
  mergeAuditEventLists,
  type WorkspaceContext,
} from '../services/firestoreSync';
import { isSessionQuotaExhausted } from '../firebase';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

const AUDIT_PAGE_SIZE = 25;

interface BlackBoxViewProps {
  state: ErpState;
  firebaseUser?: User | null;
  workspaceContext?: WorkspaceContext | null;
  pendingAuditEvents?: BlackBoxEvent[];
}

export function BlackBoxView({
  state,
  firebaseUser = null,
  workspaceContext = null,
  pendingAuditEvents = [],
}: BlackBoxViewProps) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 150);
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [eventLimit, setEventLimit] = useState(30);

  const [newAuditEvents, setNewAuditEvents] = useState<BlackBoxEvent[]>([]);
  const [newCursor, setNewCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreNew, setHasMoreNew] = useState(false);

  const [legacyEvents, setLegacyEvents] = useState<BlackBoxEvent[]>([]);
  const [nextLegacyChunk, setNextLegacyChunk] = useState<number | null>(0);
  const [hasMoreLegacy, setHasMoreLegacy] = useState(false);
  const [legacyTotalChunks, setLegacyTotalChunks] = useState<number | null>(null);

  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [hasLoadedCloudOnce, setHasLoadedCloudOnce] = useState(false);

  const loadInitialHistory = useCallback(async () => {
    if (!firebaseUser || !workspaceContext) {
      setHasLoadedCloudOnce(false);
      return;
    }
    if (isSessionQuotaExhausted()) {
      setHistoryError('Cloud quota reached — showing locally available audit events only.');
      setHasLoadedCloudOnce(true);
      return;
    }
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const [newRes, legacyRes] = await Promise.all([
        fetchRinseAuditPage({
          user: firebaseUser,
          workspace: workspaceContext,
          pageSize: AUDIT_PAGE_SIZE,
          cursor: null,
        }).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          setHistoryError(`New audit stream unavailable: ${msg}`);
          return { events: [] as BlackBoxEvent[], nextCursor: null, hasMore: false };
        }),
        fetchLegacyBlackBoxChunk({
          chunkIndex: 0,
          preferCache: true,
        }),
      ]);

      setNewAuditEvents(newRes.events);
      setNewCursor(newRes.nextCursor);
      setHasMoreNew(newRes.hasMore);

      setLegacyEvents(legacyRes.events);
      setNextLegacyChunk(legacyRes.nextChunkIndex);
      setHasMoreLegacy(legacyRes.hasMore);
      setLegacyTotalChunks(legacyRes.totalChunks > 0 ? legacyRes.totalChunks : null);
      setHasLoadedCloudOnce(true);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [firebaseUser, workspaceContext]);

  // Load page 1 ONLY when the Audit (Black Box) screen is opened — never on app startup.
  useEffect(() => {
    void loadInitialHistory();
  }, [loadInitialHistory]);

  const loadOlderHistory = useCallback(async () => {
    if (!firebaseUser || !workspaceContext || isLoadingMore) return;
    if (isSessionQuotaExhausted()) {
      setHistoryError('Cloud quota reached — cannot load older history right now.');
      return;
    }
    setIsLoadingMore(true);
    setHistoryError(null);
    try {
      const tasks: Promise<void>[] = [];
      if (hasMoreNew && newCursor) {
        tasks.push(
          fetchRinseAuditPage({
            user: firebaseUser,
            workspace: workspaceContext,
            pageSize: AUDIT_PAGE_SIZE,
            cursor: newCursor,
          }).then((res) => {
            setNewAuditEvents((prev) => mergeAuditEventLists(prev, res.events));
            setNewCursor(res.nextCursor);
            setHasMoreNew(res.hasMore);
          })
        );
      }
      if (hasMoreLegacy && nextLegacyChunk !== null) {
        tasks.push(
          fetchLegacyBlackBoxChunk({
            chunkIndex: nextLegacyChunk,
            preferCache: true,
          }).then((res) => {
            setLegacyEvents((prev) => mergeAuditEventLists(prev, res.events));
            setNextLegacyChunk(res.nextChunkIndex);
            setHasMoreLegacy(res.hasMore);
            if (res.totalChunks > 0) setLegacyTotalChunks(res.totalChunks);
          })
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setHistoryError(`Failed to load older history: ${msg}`);
    } finally {
      setIsLoadingMore(false);
    }
  }, [
    firebaseUser,
    workspaceContext,
    isLoadingMore,
    hasMoreNew,
    newCursor,
    hasMoreLegacy,
    nextLegacyChunk,
  ]);

  // Show unsynced/local events + new rinse_audit events + legacy rinse_state/blackbox events together, deduped newest-first
  const combinedEvents = useMemo(
    () => mergeAuditEventLists(pendingAuditEvents, state.blackBox, newAuditEvents, legacyEvents),
    [pendingAuditEvents, state.blackBox, newAuditEvents, legacyEvents]
  );

  const pendingIdSet = useMemo(
    () => new Set(pendingAuditEvents.map((e) => e.id)),
    [pendingAuditEvents]
  );

  const modules = useMemo(
    () => ['ALL', ...Array.from(new Set(combinedEvents.map((b) => b.module)))],
    [combinedEvents]
  );

  useEffect(() => {
    setEventLimit(30);
  }, [debouncedSearch, moduleFilter]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return combinedEvents.filter((ev) => {
      const matchesMod = moduleFilter === 'ALL' || ev.module === moduleFilter;
      const matchesQ =
        !q ||
        ev.id.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.summary.toLowerCase().includes(q) ||
        ev.recordId.toLowerCase().includes(q) ||
        ev.user.toLowerCase().includes(q);
      return matchesMod && matchesQ;
    });
  }, [combinedEvents, debouncedSearch, moduleFilter]);

  const visibleEvents = useMemo(
    () => filtered.slice(0, eventLimit),
    [filtered, eventLimit]
  );

  const hasMoreCloudPages = hasMoreNew || hasMoreLegacy;

  const exportCsv = () => {
    const headers = ['Event ID', 'Timestamp', 'User', 'Role', 'Module', 'Action', 'Record ID', 'Summary', 'Integrity Hash'];
    const rows = filtered.map((ev) => [
      ev.id,
      ev.timestamp,
      ev.user,
      ev.role,
      ev.module,
      ev.action,
      ev.recordId,
      ev.summary,
      ev.integrityHash,
    ]);
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `black-box-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderEventList = (items: BlackBoxEvent[]) => (
    <div className="divide-y divide-slate-200/60 dark:divide-white/10">
      {items.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-400">
          {isLoadingHistory
            ? 'Loading audit history page...'
            : 'No audit events match your current search or module filter.'}
        </div>
      ) : (
        items.map((ev: BlackBoxEvent) => {
          const isExpanded = expandedId === ev.id;
          const hasDiff = ev.beforeValue !== undefined || ev.afterValue !== undefined;
          const isPendingUpload = pendingIdSet.has(ev.id);
          return (
            <div key={ev.id} className="p-4 hover:bg-white/25 dark:hover:bg-white/[0.06] transition-colors text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{ev.id}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#0071E3] dark:text-[#38BDF8]">{ev.module}</span>
                  <span>·</span>
                  <span className="font-mono text-slate-700 dark:text-slate-200">{ev.action}</span>
                  <span>·</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">Ref: {ev.recordId}</span>
                  {isPendingUpload && (
                    <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      (Pending upload)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    {ev.user} ({ev.role})
                  </span>
                  <span>·</span>
                  <span>{new Date(ev.timestamp).toLocaleString()}</span>
                  <span>·</span>
                  <span title="Integrity Chain Hash">#{ev.integrityHash}</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 mt-1.5">
                <p className="text-sm text-slate-900 dark:text-slate-100">{ev.summary}</p>
                {hasDiff && (
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                    className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
                  >
                    {isExpanded ? 'Hide Before/After' : 'Inspect Before/After'}
                  </button>
                )}
              </div>

              {isExpanded && hasDiff && (
                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-200/60 dark:border-white/12 font-mono text-[11px]">
                  <div className="p-3 rounded-xl liquid-glass-subtle overflow-x-auto">
                    <p className="font-semibold text-slate-500 dark:text-slate-400 mb-1">Before Value</p>
                    <pre className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {ev.beforeValue !== undefined ? JSON.stringify(ev.beforeValue, null, 2) : '—'}
                    </pre>
                  </div>
                  <div className="p-3 rounded-xl liquid-glass-subtle overflow-x-auto">
                    <p className="font-semibold text-slate-500 dark:text-slate-400 mb-1">After Value</p>
                    <pre className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {ev.afterValue !== undefined ? JSON.stringify(ev.afterValue, null, 2) : '—'}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Black Box: Tamper-Evident Activity History
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Append-only audit trail combining new activity logs and historical archive on demand
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            {isLoadingHistory ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading page…
              </>
            ) : (
              `Append-Only Chain (${combinedEvents.length} loaded${hasMoreCloudPages ? '+' : ''})`
            )}
          </span>
          {firebaseUser && workspaceContext && (
            <button
              onClick={() => void loadInitialHistory()}
              disabled={isLoadingHistory}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingHistory ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
          <button
            onClick={exportCsv}
            className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] text-xs font-medium rounded-xl"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {historyError && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
          {historyError}
        </div>
      )}

      <ExpandableHistoryCard
        title="Append-Only Audit Trail"
        subtitle={
          hasLoadedCloudOnce
            ? `Showing new audit entries + archived history${legacyTotalChunks ? ` (archive pages: ${legacyTotalChunks})` : ''}`
            : 'Tamper-evident log loaded page by page on demand with before/after diff inspector'
        }
        icon={<ShieldCheck className="w-4 h-4" />}
        countBadge={
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
            {filtered.length} events
          </span>
        }
        maxHeightClass="max-h-[440px]"
        expandLabel="Expand Full Black Box Inspector"
        toolbar={
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Event ID, user, record ID, or summary..."
                className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 liquid-glass-subtle rounded-xl">
              {modules.map((mod) => (
                <button
                  key={mod}
                  onClick={() => setModuleFilter(mod)}
                  className={`px-2.5 py-1 min-h-[32px] text-xs font-medium rounded-lg whitespace-nowrap ${
                    moduleFilter === mod
                      ? 'bg-white/60 dark:bg-white/15 border border-white/60 dark:border-white/25 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mod}
                </button>
              ))}
            </div>
          </div>
        }
        footer={
          <div className="space-y-2">
            <WindowPaginationFooter
              shownCount={visibleEvents.length}
              totalCount={filtered.length}
              step={30}
              onShowMore={() => setEventLimit((n) => n + 30)}
              onShowAll={() => setEventLimit(filtered.length)}
              itemLabel="events"
            />
            {hasMoreCloudPages && (
              <div className="flex justify-center pt-1">
                <button
                  onClick={() => void loadOlderHistory()}
                  disabled={isLoadingMore}
                  className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 min-h-[36px] text-xs font-medium rounded-xl disabled:opacity-60"
                >
                  {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isLoadingMore ? 'Loading older history…' : 'Load Older History Page'}
                </button>
              </div>
            )}
          </div>
        }
        renderExpanded={() => renderEventList(filtered)}
      >
        {renderEventList(visibleEvents)}
      </ExpandableHistoryCard>
    </div>
  );
}
