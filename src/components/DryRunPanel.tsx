import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Play,
  ShieldCheck,
} from 'lucide-react';
import type { ErpState } from '../types/erp';
import {
  runMigrationDryRun,
  type MigrationDryRunReport,
} from '../services/recordCodec';

interface DryRunPanelProps {
  state: ErpState;
  currentUserRole: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatNumber(n: number): string {
  return n.toLocaleString();
}

export function DryRunPanel({ state, currentUserRole }: DryRunPanelProps) {
  const [report, setReport] = useState<MigrationDryRunReport | null>(null);
  const [includeOptionalIndex, setIncludeOptionalIndex] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Strictly Owner-only visibility
  if (currentUserRole !== 'Owner') {
    return null;
  }

  const handleRunDryRun = () => {
    setRunning(true);
    setError(null);
    try {
      // Strictly read-only in-memory calculation — zero Firestore writes, no lock required.
      const nextReport = runMigrationDryRun(state, {
        includeOptionalVerificationIndex: includeOptionalIndex,
      });
      setReport(nextReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dry run failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadReport = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rinse-v3-dry-run-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Database className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
            v3 Migration Dry Run (Owner Only)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Read-only estimate of record counts, document sizes, index entries, and units before any lock or migration.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-md liquid-glass-subtle text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="w-3 h-3" />
          0 Writes · No Lock
        </span>
      </div>

      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={includeOptionalIndex}
          onChange={(e) => setIncludeOptionalIndex(e.target.checked)}
        />
        Include optional <span className="font-mono text-[11px]">(entityType, isDeleted, syncSeq)</span> verification index
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleRunDryRun}
          disabled={running}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl btn-primary disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Calculating…' : report ? 'Re-run Dry Run' : 'Run Dry Run'}
        </button>
        {report && (
          <button
            type="button"
            onClick={handleDownloadReport}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-xl btn-secondary"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        )}
      </div>

      {error && (
        <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-white/12 text-xs">
          {/* Top Summary Cards */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-xl liquid-glass-subtle">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Total Docs to Create
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {formatNumber(report.totalDocsToWrite)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {formatNumber(report.totalRecordDocs)} records · {report.totalConfigDocs} configs · {report.totalLogoDocs} logo{report.totalLogoDocs === 1 ? '' : 's'}
              </div>
            </div>

            <div className="p-2.5 rounded-xl liquid-glass-subtle">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Migration Write Units
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {formatNumber(report.migrationTotalWriteUnits)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                {formatNumber(report.migrationDocWriteUnits)} doc + {formatNumber(report.migrationIndexWriteUnits)} idx ({report.pctOfDailyWriteQuota}% of 40k)
              </div>
            </div>

            <div className="p-2.5 rounded-xl liquid-glass-subtle">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                One New Order (Est.)
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                ~{formatNumber(report.scenarios.oneNewOrder.totalWriteUnits)} write units
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                {report.scenarios.oneNewOrder.docWriteUnits} doc + {report.scenarios.oneNewOrder.indexWriteUnits} idx · {report.scenarios.oneNewOrder.readUnits} read
              </div>
            </div>

            <div className="p-2.5 rounded-xl liquid-glass-subtle">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Warm Reload (0 / 10 Δ)
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {report.scenarios.warmReloadZeroChanges.readUnits} / {report.scenarios.warmReloadTenChanges.readUnits} read units
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                Cold load: ~{formatNumber(report.scenarios.coldFirstLoad.readUnits)} read
              </div>
            </div>
          </div>

          {/* Quota & Pacing Status */}
          <div
            className={`p-2.5 rounded-xl border flex items-start gap-2 text-[11px] ${
              report.quotaWarningLevel === 'exceeds'
                ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-200'
                : report.quotaWarningLevel === 'caution'
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200'
                  : 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            {report.quotaWarningLevel === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className="font-semibold">{report.recommendedBatchPacing}</div>
              <div>
                Writes performed: <span className="font-mono font-semibold">0</span> · Excluded audit entries:{' '}
                <span className="font-mono">{formatNumber(report.excludedAuditCount)}</span> (untouched) · Optional 3rd index adds{' '}
                <span className="font-mono">{formatNumber(report.optionalIndexExtraMigrationUnits)}</span> units.
              </div>
            </div>
          </div>

          {/* Logo Deduplication Summary */}
          <div className="p-2.5 rounded-xl liquid-glass-subtle flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Logo Deduplication
            </span>
            <span className="text-slate-600 dark:text-slate-300 tabular-nums">
              {report.logoStats.uniqueLogoCount} unique ({formatBytes(report.logoStats.dedupedLogoBytes)}) ·{' '}
              {report.logoStats.invoiceLogoRefCount} invoice snapshot{report.logoStats.invoiceLogoRefCount === 1 ? '' : 's'} · Saved{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {formatBytes(report.logoStats.bytesSaved)}
              </strong>
            </span>
          </div>

          {/* Oversized Docs Warning */}
          {report.oversizedDocs.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-1 text-[11px] text-amber-900 dark:text-amber-200">
              <div className="font-semibold inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Large Documents Flagged ({report.oversizedDocs.length})
              </div>
              <div className="max-h-20 overflow-y-auto space-y-0.5 font-mono text-[10px]">
                {report.oversizedDocs.slice(0, 10).map((d) => (
                  <div key={d.docId} className="flex justify-between gap-2">
                    <span className="truncate">{d.docId}</span>
                    <span className="shrink-0">{formatBytes(d.bytes)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Index Entry Breakdown */}
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Index Entries ({formatNumber(report.totalIndexEntries)} · {formatBytes(report.totalIndexBytes)})
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/10">
              <table className="w-full text-[10px] text-left">
                <thead className="bg-slate-100/70 dark:bg-white/5 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 px-2 font-medium">Index</th>
                    <th className="py-1.5 px-2 font-medium text-right">Entries</th>
                    <th className="py-1.5 px-2 font-medium text-right">Units</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/8 text-slate-700 dark:text-slate-300">
                  {report.indexBreakdown.map((idx) => (
                    <tr key={idx.id} className={idx.included ? '' : 'opacity-45'}>
                      <td className="py-1 px-2">
                        <div className="font-mono truncate max-w-[190px]">{idx.collection}: ({idx.fields.join(', ')})</div>
                      </td>
                      <td className="py-1 px-2 text-right tabular-nums">{formatNumber(idx.entryCount)}</td>
                      <td className="py-1 px-2 text-right tabular-nums">{formatNumber(idx.writeUnits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Entity Breakdown */}
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Per-Entity Sizes &amp; Units
            </div>
            <div className="max-h-52 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/10">
              <table className="w-full text-[10px] text-left">
                <thead className="sticky top-0 bg-slate-100/90 dark:bg-slate-900/90 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 px-2 font-medium">Entity</th>
                    <th className="py-1.5 px-1.5 font-medium text-right">Count</th>
                    <th className="py-1.5 px-1.5 font-medium text-right">Avg</th>
                    <th className="py-1.5 px-1.5 font-medium text-right">Max</th>
                    <th className="py-1.5 px-2 font-medium text-right">Units</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/8 text-slate-700 dark:text-slate-300">
                  {report.entityBreakdown
                    .filter((row) => row.count > 0)
                    .map((row) => (
                      <tr key={row.entityType}>
                        <td className="py-1 px-2 truncate max-w-[120px]">{row.label}</td>
                        <td className="py-1 px-1.5 text-right tabular-nums">{formatNumber(row.count)}</td>
                        <td className="py-1 px-1.5 text-right tabular-nums">{formatBytes(row.avgBytes)}</td>
                        <td className="py-1 px-1.5 text-right tabular-nums">
                          {formatBytes(row.maxBytes)}
                        </td>
                        <td className="py-1 px-2 text-right tabular-nums font-medium">
                          {formatNumber(row.totalWriteUnits)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Money Totals Verification Baseline */}
          <div className="p-2.5 rounded-xl liquid-glass-subtle space-y-1 text-[10px] text-slate-600 dark:text-slate-300">
            <div className="font-semibold text-slate-700 dark:text-slate-200 text-[11px]">
              Money Totals Baseline (Verification Gate)
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
              <span>Orders Total: {formatNumber(report.verificationTotals.moneyTotals.ordersTotalAmount)}</span>
              <span>Orders Paid: {formatNumber(report.verificationTotals.moneyTotals.ordersPaidAmount)}</span>
              <span>Invoices Total: {formatNumber(report.verificationTotals.moneyTotals.invoicesGrandTotal)}</span>
              <span>Invoices Due: {formatNumber(report.verificationTotals.moneyTotals.invoicesDueAmount)}</span>
              <span>Journal DR: {formatNumber(report.verificationTotals.moneyTotals.journalDebitTotal)}</span>
              <span>Journal CR: {formatNumber(report.verificationTotals.moneyTotals.journalCreditTotal)}</span>
              <span>Cust. Due: {formatNumber(report.verificationTotals.moneyTotals.customersOutstanding)}</span>
              <span>Expenses: {formatNumber(report.verificationTotals.moneyTotals.expensesTotal)}</span>
            </div>
          </div>

          <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {report.caveat}
          </p>
        </div>
      )}
    </div>
  );
}
