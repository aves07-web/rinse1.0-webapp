import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { ErpState } from '../types/erp';
import {
  AccountingMismatchSeverity,
  auditAccountingMismatches,
  formatMoney,
} from '../utils/accounting';

interface AccountingMismatchReportProps {
  state: ErpState;
}

export function AccountingMismatchReport({ state }: AccountingMismatchReportProps) {
  const sym = state.settings.currencySymbol;
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AccountingMismatchSeverity>('ALL');

  const report = useMemo(() => auditAccountingMismatches(state), [state]);
  const { items, counts } = report;

  const filtered = useMemo(() => {
    if (severityFilter === 'ALL') return items;
    return items.filter((m) => m.severity === severityFilter);
  }, [items, severityFilter]);

  return (
    <div className="space-y-4">
      <div className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Owner Accounting Mismatch Audit (Read-Only)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Lists existing discrepancies across orders, invoices, customer/corporate balances, staff advances, and ledger accounts without modifying any record.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {(['ALL', 'high', 'medium', 'low'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-3 py-1.5 min-h-[34px] rounded-xl font-medium transition-colors whitespace-nowrap ${
                  severityFilter === sev ? 'btn-primary' : 'btn-secondary'
                }`}
              >
                {sev === 'ALL'
                  ? `All (${counts.total})`
                  : sev === 'high'
                  ? `High (${counts.high})`
                  : sev === 'medium'
                  ? `Medium (${counts.medium})`
                  : `Low (${counts.low})`}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl liquid-glass-subtle">
            <p className="text-slate-500 dark:text-slate-400">Total Findings</p>
            <p className="text-xl font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {counts.total}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-300/40 dark:border-rose-400/25">
            <p className="text-rose-700 dark:text-rose-300">High</p>
            <p className="text-xl font-mono font-semibold text-rose-800 dark:text-rose-200 mt-1 tabular-nums">
              {counts.high}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-300/40 dark:border-amber-400/25">
            <p className="text-amber-700 dark:text-amber-300">Medium</p>
            <p className="text-xl font-mono font-semibold text-amber-800 dark:text-amber-200 mt-1 tabular-nums">
              {counts.medium}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-300/40 dark:border-sky-400/25">
            <p className="text-sky-700 dark:text-sky-300">Low</p>
            <p className="text-xl font-mono font-semibold text-sky-800 dark:text-sky-200 mt-1 tabular-nums">
              {counts.low}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span>
            This report is strictly read-only. No existing records, invoices, or journal entries are changed automatically.
          </span>
        </div>
      </div>

      <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
        {filtered.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No mismatches found in this view
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All checked ledger totals, balances, and links are consistent.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse erp-table">
              <thead>
                <tr className="border-b border-slate-200/70 dark:border-white/12 whitespace-nowrap">
                  <th className="py-2 pr-2">Severity</th>
                  <th className="py-2 px-2">Category</th>
                  <th className="py-2 px-2">Record</th>
                  <th className="py-2 px-2">Details</th>
                  <th className="py-2 px-2 text-right">Expected</th>
                  <th className="py-2 px-2 text-right">Actual</th>
                  <th className="py-2 pl-2 text-right">Difference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                {filtered.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          m.severity === 'high'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/30'
                            : m.severity === 'medium'
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/30'
                            : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/30'
                        }`}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {m.severity === 'high'
                          ? 'High'
                          : m.severity === 'medium'
                          ? 'Medium'
                          : 'Low'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">
                      {m.category}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap font-mono text-slate-900 dark:text-slate-100">
                      {m.recordId || '—'}
                    </td>
                    <td className="py-2.5 px-2 text-slate-600 dark:text-slate-300 min-w-[220px]">
                      {m.summary}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                      {typeof m.expected === 'number' ? formatMoney(m.expected, sym) : '—'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                      {typeof m.actual === 'number' ? formatMoney(m.actual, sym) : '—'}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono tabular-nums whitespace-nowrap font-semibold text-rose-700 dark:text-rose-300">
                      {typeof m.difference === 'number' ? formatMoney(m.difference, sym) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
