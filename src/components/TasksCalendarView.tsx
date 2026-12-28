import { useEffect, useState } from 'react';
import {
  BellRing,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { ErpState, ScheduledTask } from '../types/erp';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface TasksCalendarViewProps {
  state: ErpState;
  onAddTask: (task: Omit<ScheduledTask, 'id'>) => void;
  onToggleTaskStatus: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onBulkDeleteTasks?: (taskIds: string[]) => void;
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
  onToggleRule: (ruleId: string) => void;
  onRunAutomatedScan: () => void;
  browserPermission: NotificationPermission | 'unsupported';
  onRequestBrowserPermission: () => void;
}

export function TasksCalendarView({
  state,
  onAddTask,
  onToggleTaskStatus,
  onDeleteTask,
  onBulkDeleteTasks,
  onRequestDelete,
  onToggleRule,
  onRunAutomatedScan,
  browserPermission,
  onRequestBrowserPermission,
}: TasksCalendarViewProps) {
  const [subTab, setSubTab] = useState<'calendar' | 'tasks' | 'sync'>('calendar');
  const [currentMonth, setCurrentMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [copiedFeed, setCopiedFeed] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [taskLimit, setTaskLimit] = useState(25);
  const [dayLimit, setDayLimit] = useState(25);

  useEffect(() => {
    setDayLimit(25);
  }, [selectedDateStr]);

  // New Task Form State
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ScheduledTask['category']>('Order Delivery');
  const [priority, setPriority] = useState<ScheduledTask['priority']>('High');
  const [dueDateTime, setDueDateTime] = useState(() => {
    const d = new Date(Date.now() + 3600 * 1000 * 3);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState(60);
  const [assignee, setAssignee] = useState('Owner');

  const formatIcsStamp = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '20261118T120000Z';
    return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  };

  const escapeIcs = (text: string) =>
    text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

  const downloadAllTasksIcs = () => {
    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Rinse//Laundry Operations & Task Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${escapeIcs(state.settings.companyName || 'Rinse')} Operations`,
    ];
    for (const task of state.tasks) {
      const start = formatIcsStamp(task.dueAt);
      const end = formatIcsStamp(new Date(new Date(task.dueAt).getTime() + 30 * 60000).toISOString());
      lines.push(
        'BEGIN:VEVENT',
        `UID:${task.id}@rinse.local`,
        `DTSTAMP:${formatIcsStamp(new Date().toISOString())}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
        `SUMMARY:${escapeIcs(`[${task.priority}] ${task.title}`)}`,
        `DESCRIPTION:${escapeIcs(`${task.description} | Assignee: ${task.assignee} | Status: ${task.status}`)}`,
        `CATEGORIES:${escapeIcs(task.category)}`,
        `STATUS:${task.status === 'Completed' ? 'COMPLETED' : 'CONFIRMED'}`,
        'END:VEVENT'
      );
    }
    for (const order of state.orders) {
      if (order.stage === 'Delivered') continue;
      const start = formatIcsStamp(order.expectedDeliveryAt);
      const end = formatIcsStamp(
        new Date(new Date(order.expectedDeliveryAt).getTime() + 30 * 60000).toISOString()
      );
      lines.push(
        'BEGIN:VEVENT',
        `UID:ORDER-${order.id}@rinse.local`,
        `DTSTAMP:${formatIcsStamp(order.createdAt)}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
        `SUMMARY:${escapeIcs(`Delivery Due: ${order.id} (${order.customerName})`)}`,
        `DESCRIPTION:${escapeIcs(`Stage: ${order.stage} | Tier: ${order.deliveryOptionName}`)}`,
        'END:VEVENT'
      );
    }
    lines.push('END:VCALENDAR');
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rinse-calendar.ics';
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCalendarJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      tasks: state.tasks,
      upcomingDeliveries: state.orders
        .filter((o) => o.stage !== 'Delivered')
        .map((o) => ({
          orderId: o.id,
          customerName: o.customerName,
          stage: o.stage,
          expectedDeliveryAt: o.expectedDeliveryAt,
        })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rinse-calendar-events.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddTask({
      title: title.trim(),
      description: description.trim(),
      category,
      priority,
      status: 'Pending',
      dueAt: new Date(dueDateTime).toISOString(),
      reminderMinutesBefore,
      assignee,
      autoGenerated: false,
    });
    setTitle('');
    setDescription('');
  };

  const downloadTaskIcs = (task: ScheduledTask) => {
    const dtStart = new Date(task.dueAt).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const dtEnd =
      new Date(new Date(task.dueAt).getTime() + 30 * 60000).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Rinse//Task Event//EN',
      'BEGIN:VEVENT',
      `UID:${task.id}@rinse.local`,
      `DTSTAMP:${dtStart}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${task.title}`,
      `DESCRIPTION:${task.description}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${task.title}`,
      `TRIGGER:-PT${task.reminderMinutesBefore}M`,
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${task.id.toLowerCase()}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyFeedUrl = () => {
    const summary = `${state.tasks.length} task(s), ${state.orders.filter((o) => o.stage !== 'Delivered').length} active delivery deadline(s)`;
    navigator.clipboard?.writeText(summary);
    setCopiedFeed(true);
    setTimeout(() => setCopiedFeed(false), 2000);
  };

  // Calendar grid generation
  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const calendarCells: Array<{ dateStr: string; day: number } | null> = [];
  for (let i = 0; i < firstDayOfWeek; i++) calendarCells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    calendarCells.push({ dateStr: `${year}-${mm}-${dd}`, day });
  }

  // Combine scheduled tasks + order deadlines for calendar cells
  const getEventsForDate = (dateStr: string) => {
    const tasksOnDate = state.tasks.filter((t) => t.dueAt.slice(0, 10) === dateStr);
    const ordersOnDate = state.orders.filter(
      (o) => o.stage !== 'Delivered' && o.expectedDeliveryAt.slice(0, 10) === dateStr
    );
    return { tasksOnDate, ordersOnDate };
  };

  const selectedEvents = getEventsForDate(selectedDateStr);

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Task Management &amp; Calendar Automation
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Schedule washing batches, delivery deadlines, corporate cutoffs, and automated notifications
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 liquid-glass-subtle rounded-xl self-start sm:self-auto">
          <button
            onClick={() => setSubTab('calendar')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              subTab === 'calendar'
                ? 'bg-white/60 dark:bg-white/15 border border-white/60 dark:border-white/25 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Calendar Grid
          </button>
          <button
            onClick={() => setSubTab('tasks')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              subTab === 'tasks'
                ? 'bg-white/60 dark:bg-white/15 border border-white/60 dark:border-white/25 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All Tasks ({state.tasks.filter((t) => t.status !== 'Completed').length})
          </button>
          <button
            onClick={() => setSubTab('sync')}
            className={`px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              subTab === 'sync'
                ? 'bg-white/60 dark:bg-white/15 border border-white/60 dark:border-white/25 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Calendar API &amp; Alerts
          </button>
        </div>
      </div>

      <div className="bento-dense-grid grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
        {/* Left 8 Columns: Active Tab View */}
        <div className="lg:col-span-8 space-y-3.5 sm:space-y-4">
          {subTab === 'calendar' && (
            <div className="space-y-4">
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {currentMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentMonth(new Date(year, month - 1, 1))}
                    className="btn-secondary p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition-colors"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => {
                      const d = new Date();
                      setCurrentMonth(new Date(d.getFullYear(), d.getMonth(), 1));
                      setSelectedDateStr(d.toISOString().slice(0, 10));
                    }}
                    className="btn-secondary px-3.5 py-1.5 min-h-[38px] text-xs font-medium rounded-xl transition-colors"
                  >
                    Today
                  </button>
                  <button
                    onClick={() => setCurrentMonth(new Date(year, month + 1, 1))}
                    className="btn-secondary p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition-colors"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="max-md:overflow-x-auto max-md:overscroll-x-contain">
                <div className="max-md:min-w-[640px]">
                  <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d} className="py-1">
                        {d}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1.5">
                    {calendarCells.map((cell, idx) => {
                      if (!cell) {
                        return <div key={`empty-${idx}`} className="h-20 sm:h-24 rounded-xl bg-white/10 dark:bg-white/[0.02] border border-white/15 dark:border-white/[0.05]" />;
                      }
                      const { tasksOnDate, ordersOnDate } = getEventsForDate(cell.dateStr);
                      const isSelected = cell.dateStr === selectedDateStr;
                      const isToday = cell.dateStr === new Date().toISOString().slice(0, 10);
                      const totalEvents = tasksOnDate.length + ordersOnDate.length;

                      return (
                        <button
                          key={cell.dateStr}
                          onClick={() => setSelectedDateStr(cell.dateStr)}
                          className={`h-20 sm:h-24 p-1.5 sm:p-2 rounded-xl text-left flex flex-col justify-between transition-[background-color,border-color,color,box-shadow] border ${
                            isSelected
                              ? 'bg-[#1677E8]/15 dark:bg-sky-500/20 border-[#0071E3] dark:border-[#38BDF8] shadow-sm'
                              : 'liquid-glass-subtle hover:bg-white/35 dark:hover:bg-white/10'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span
                              className={`text-xs font-mono tabular-nums font-semibold ${
                                isToday ? 'text-[#0071E3] dark:text-[#38BDF8]' : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {cell.day}
                            </span>
                            {totalEvents > 0 && (
                              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                {totalEvents}
                              </span>
                            )}
                          </div>

                          <div className="space-y-1 overflow-hidden w-full">
                            {tasksOnDate.slice(0, 2).map((t) => (
                              <div
                                key={t.id}
                                className={`text-[10px] truncate font-medium ${
                                  t.status === 'Completed'
                                    ? 'text-slate-400 dark:text-slate-400 line-through'
                                    : t.priority === 'Urgent'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-[#0071E3] dark:text-[#38BDF8]'
                                }`}
                              >
                                {t.title}
                              </div>
                            ))}
                            {ordersOnDate.slice(0, 1).map((o) => (
                              <div key={o.id} className="text-[10px] truncate text-emerald-700 dark:text-emerald-400 font-medium">
                                Due: {o.id}
                              </div>
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              </div>

              {/* Selected Date Breakdown in Bounded Scroll Window */}
              <ExpandableHistoryCard
                title={`Schedule for ${selectedDateStr}`}
                subtitle="Tasks & retail delivery deadlines scheduled on selected date"
                icon={<CalendarClock className="w-4 h-4" />}
                countBadge={
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                    {selectedEvents.tasksOnDate.length + selectedEvents.ordersOnDate.length} items
                  </span>
                }
                maxHeightClass="max-h-[320px]"
                bodyClassName="p-3.5 sm:p-4 space-y-2.5"
                expandLabel="Expand Daily Schedule"
                footer={
                  selectedEvents.tasksOnDate.length + selectedEvents.ordersOnDate.length > 0 ? (
                    <WindowPaginationFooter
                      shownCount={Math.min(dayLimit, selectedEvents.tasksOnDate.length + selectedEvents.ordersOnDate.length)}
                      totalCount={selectedEvents.tasksOnDate.length + selectedEvents.ordersOnDate.length}
                      onShowMore={() => setDayLimit((n) => n + 25)}
                      onShowAll={() => setDayLimit(selectedEvents.tasksOnDate.length + selectedEvents.ordersOnDate.length)}
                      itemLabel="schedule items"
                    />
                  ) : undefined
                }
                renderExpanded={() =>
                  selectedEvents.tasksOnDate.length === 0 && selectedEvents.ordersOnDate.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No tasks or delivery deadlines scheduled for this date.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedEvents.tasksOnDate.map((t) => (
                        <div
                          key={t.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3.5 rounded-xl liquid-glass-subtle"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-slate-700 dark:text-slate-200">{t.category}</span>
                              <span>·</span>
                              <span>{t.priority}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {new Date(t.dueAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                              <span>·</span>
                              <span>{t.assignee}</span>
                            </div>
                            <p
                              className={`text-sm font-medium mt-0.5 ${
                                t.status === 'Completed' ? 'line-through text-slate-400 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {t.title}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() => downloadTaskIcs(t)}
                              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0071E3] dark:hover:text-[#38BDF8] hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                              title="Export .ics calendar event"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => onToggleTaskStatus(t.id)}
                              className={`px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
                                t.status === 'Completed'
                                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-400'
                                  : 'btn-secondary'
                              }`}
                            >
                              {t.status === 'Completed' ? 'Done' : 'Mark Done'}
                            </button>
                          </div>
                        </div>
                      ))}
                      {selectedEvents.ordersOnDate.map((o) => (
                        <div
                          key={o.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3.5 rounded-xl liquid-glass-subtle"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                              Retail Order Delivery Deadline · {o.deliveryOptionName}
                            </div>
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                              {o.id} — {o.customerName} ({o.stage})
                            </p>
                          </div>
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            {new Date(o.expectedDeliveryAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                }
              >
                {selectedEvents.tasksOnDate.length === 0 && selectedEvents.ordersOnDate.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No tasks or delivery deadlines scheduled for this date.</p>
                ) : (
                  <>
                    {selectedEvents.tasksOnDate.slice(0, dayLimit).map((t) => (
                      <div
                        key={t.id}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3.5 rounded-xl liquid-glass-subtle"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">{t.category}</span>
                            <span>·</span>
                            <span>{t.priority}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">
                              {new Date(t.dueAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            <span>·</span>
                            <span>{t.assignee}</span>
                          </div>
                          <p
                            className={`text-sm font-medium mt-0.5 ${
                              t.status === 'Completed' ? 'line-through text-slate-400 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {t.title}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => downloadTaskIcs(t)}
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0071E3] dark:hover:text-[#38BDF8] hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                            title="Export .ics calendar event"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onToggleTaskStatus(t.id)}
                            className={`px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
                              t.status === 'Completed'
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-400'
                                : 'btn-secondary'
                            }`}
                          >
                            {t.status === 'Completed' ? 'Done' : 'Mark Done'}
                          </button>
                        </div>
                      </div>
                    ))}
                    {selectedEvents.ordersOnDate.slice(0, Math.max(0, dayLimit - selectedEvents.tasksOnDate.length)).map((o) => (
                      <div
                        key={o.id}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3.5 rounded-xl liquid-glass-subtle"
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                            Retail Order Delivery Deadline · {o.deliveryOptionName}
                          </div>
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                            {o.id} — {o.customerName} ({o.stage})
                          </p>
                        </div>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {new Date(o.expectedDeliveryAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </ExpandableHistoryCard>
            </div>
          )}

          {subTab === 'tasks' && (
            <ExpandableHistoryCard
              title="Operational Task Queue"
              subtitle="Scheduled batch runs, delivery cutoffs & reminders"
              icon={<CalendarClock className="w-4 h-4" />}
              countBadge={
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                  {state.tasks.length} tasks
                </span>
              }
              headerActions={
                <div className="flex flex-wrap items-center gap-1.5">
                  {state.tasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedTaskIds.length === state.tasks.length) {
                          setSelectedTaskIds([]);
                        } else {
                          setSelectedTaskIds(state.tasks.map((t) => t.id));
                        }
                      }}
                      className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline px-1.5"
                    >
                      {selectedTaskIds.length === state.tasks.length ? 'Clear' : 'Select all'}
                    </button>
                  )}
                  {selectedTaskIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const doBulk = () => {
                          if (onBulkDeleteTasks) {
                            onBulkDeleteTasks(selectedTaskIds);
                          } else {
                            selectedTaskIds.forEach((id) => onDeleteTask(id));
                          }
                          setSelectedTaskIds([]);
                        };
                        if (onRequestDelete) {
                          onRequestDelete({
                            itemType: selectedTaskIds.length === 1 ? 'Scheduled Task' : 'Scheduled Tasks',
                            itemNameOrId:
                              selectedTaskIds.length === 1
                                ? state.tasks.find((t) => t.id === selectedTaskIds[0])?.title ||
                                  selectedTaskIds[0]
                                : `${selectedTaskIds.length} selected tasks`,
                            bulkCount: selectedTaskIds.length > 1 ? selectedTaskIds.length : undefined,
                            bodyText: `Permanently delete ${selectedTaskIds.length} scheduled task(s) from the task queue and calendar feed? This action cannot be undone.`,
                            onConfirmDelete: doBulk,
                          });
                        } else {
                          doBulk();
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg btn-danger"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete ({selectedTaskIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={downloadAllTasksIcs}
                    className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg"
                  >
                    <Download className="w-3 h-3" />
                    .ics
                  </button>
                </div>
              }
              maxHeightClass="max-h-[420px]"
              bodyClassName="px-4 sm:px-5"
              expandLabel="Expand Operational Task Queue"
              footer={
                <WindowPaginationFooter
                  shownCount={Math.min(taskLimit, state.tasks.length)}
                  totalCount={state.tasks.length}
                  onShowMore={() => setTaskLimit((n) => n + 25)}
                  onShowAll={() => setTaskLimit(state.tasks.length)}
                  itemLabel="tasks"
                />
              }
              renderExpanded={() => (
                <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {state.tasks.map((t) => {
                    const isChecked = selectedTaskIds.includes(t.id);
                    return (
                      <div key={t.id} className="py-3.5 flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedTaskIds((prev) => [...prev, t.id]);
                              } else {
                                setSelectedTaskIds((prev) => prev.filter((id) => id !== t.id));
                              }
                            }}
                            aria-label={`Select ${t.title}`}
                            className="mt-1 rounded border-slate-300 dark:border-white/25 text-[#0071E3]"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span
                                className={`font-semibold ${
                                  t.priority === 'Urgent'
                                    ? 'text-red-600 dark:text-red-400'
                                    : t.priority === 'High'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {t.priority}
                              </span>
                              <span>·</span>
                              <span>{t.category}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {new Date(t.dueAt).toLocaleString([], {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              <span>·</span>
                              <span>Assignee: {t.assignee}</span>
                            </div>
                            <p
                              className={`text-sm font-semibold mt-1 ${
                                t.status === 'Completed' ? 'line-through text-slate-400 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {t.title}
                            </p>
                            {t.description && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{t.description}</p>}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => downloadTaskIcs(t)}
                            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0071E3] dark:hover:text-[#38BDF8] hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                            title="Download .ics calendar invite"
                          >
                            <Calendar className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onToggleTaskStatus(t.id)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
                              t.status === 'Completed'
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-400'
                                : 'btn-secondary'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t.status === 'Completed' ? 'Completed' : 'Complete'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            >
              <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                {state.tasks.slice(0, taskLimit).map((t) => {
                  const isChecked = selectedTaskIds.includes(t.id);
                  return (
                    <div key={t.id} className="py-4 flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedTaskIds((prev) => [...prev, t.id]);
                            } else {
                              setSelectedTaskIds((prev) => prev.filter((id) => id !== t.id));
                            }
                          }}
                          aria-label={`Select ${t.title}`}
                          className="mt-1 rounded border-slate-300 dark:border-white/25 text-[#0071E3]"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span
                              className={`font-semibold ${
                                t.priority === 'Urgent'
                                  ? 'text-red-600 dark:text-red-400'
                                  : t.priority === 'High'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {t.priority}
                            </span>
                            <span>·</span>
                            <span>{t.category}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">
                              {new Date(t.dueAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <span>·</span>
                            <span>Assignee: {t.assignee}</span>
                            <span>·</span>
                            <span>Alert {t.reminderMinutesBefore}m prior</span>
                          </div>
                          <p
                            className={`text-sm font-semibold mt-1 ${
                              t.status === 'Completed' ? 'line-through text-slate-400 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {t.title}
                          </p>
                          {t.description && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{t.description}</p>}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => downloadTaskIcs(t)}
                          className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0071E3] dark:hover:text-[#38BDF8] hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                          title="Download .ics calendar invite"
                        >
                          <Calendar className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onToggleTaskStatus(t.id)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
                            t.status === 'Completed'
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-400'
                              : 'btn-secondary'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t.status === 'Completed' ? 'Completed' : 'Complete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onRequestDelete) {
                              onRequestDelete({
                                itemType: 'Scheduled Task',
                                itemNameOrId: `${t.title} (${t.id})`,
                                bodyText: `Delete scheduled task "${t.title}" due ${new Date(t.dueAt).toLocaleString()}?`,
                                onConfirmDelete: () => {
                                  onDeleteTask(t.id);
                                  setSelectedTaskIds((prev) => prev.filter((id) => id !== t.id));
                                },
                              });
                            } else {
                              onDeleteTask(t.id);
                            }
                          }}
                          className="p-2 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-rose-500/10 transition-colors"
                          aria-label="Delete task"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ExpandableHistoryCard>
          )}

          {subTab === 'sync' && (
            <div className="space-y-3.5 sm:space-y-4">
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Standard Calendar APIs &amp; iCalendar (.ics) Feed
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Subscribe from Apple Calendar, Outlook, Thunderbird, or local LAN workstations using the RFC 5545
                    feed or JSON REST endpoint. Works locally without internet dependency.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl liquid-glass-subtle">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">iCalendar Export (.ics)</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={copyFeedUrl}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedFeed ? 'Copied Summary' : 'Copy Summary'}
                        </button>
                        <button
                          type="button"
                          onClick={downloadAllTasksIcs}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download .ics
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5">
                      Generates an offline RFC 5545 calendar file for Apple Calendar, Outlook, or Google Calendar directly in your browser.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl liquid-glass-subtle flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Calendar Schedule JSON Export</span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Export scheduled tasks and order delivery deadlines as JSON.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={downloadCalendarJson}
                      className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export JSON
                    </button>
                  </div>
                </div>
              </div>

              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Automated Notification Engine</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Evaluates delivery deadlines, chemical thresholds, and corporate cutoffs automatically
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {browserPermission !== 'granted' && browserPermission !== 'unsupported' && (
                      <button
                        onClick={onRequestBrowserPermission}
                        className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        Allow Desktop Alerts
                      </button>
                    )}
                    <button
                      onClick={onRunAutomatedScan}
                      className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg active:scale-[0.97]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Run Automated Scan
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {state.notificationRules.map((rule) => (
                    <div key={rule.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{rule.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Trigger: {rule.triggerType} · Lead time: {rule.leadMinutes} min
                        </p>
                      </div>
                      <button
                        onClick={() => onToggleRule(rule.id)}
                        className={`px-3.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg transition-colors ${
                          rule.enabled
                            ? 'btn-primary'
                            : 'btn-secondary'
                        }`}
                      >
                        {rule.enabled ? 'Active' : 'Disabled'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right 4 Columns: Create Scheduled Task Form */}
        <div className="lg:col-span-4 liquid-glass rounded-2xl p-3.5 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200/70 dark:border-white/12">
            Schedule Operational Task
          </h2>
          <form onSubmit={handleCreateTask} className="space-y-4 mt-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Task Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Inspect Hotel Regency Ironing Batch"
                className="w-full px-3 py-2 min-h-[40px] text-sm rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Category</label>
                <LiquidGlassSelect
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ScheduledTask['category'])}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="Order Delivery">Order Delivery</option>
                  <option value="Washing Cycle">Washing Cycle</option>
                  <option value="Corporate Billing">Corporate Billing</option>
                  <option value="Inventory Alert">Inventory Alert</option>
                  <option value="Expense Due">Expense Due</option>
                  <option value="Payroll">Payroll</option>
                  <option value="General">General</option>
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Priority</label>
                <LiquidGlassSelect
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as ScheduledTask['priority'])}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="Low">Low</option>
                  <option value="Normal">Normal</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </LiquidGlassSelect>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Due Date &amp; Time</label>
              <input
                type="datetime-local"
                required
                value={dueDateTime}
                onChange={(e) => setDueDateTime(e.target.value)}
                className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Assignee</label>
                <LiquidGlassSelect
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="Owner">Owner</option>
                  {state.employees.map((emp) => (
                    <option key={emp.id} value={emp.name}>
                      {emp.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Notify Before (min)</label>
                <input
                  type="number"
                  min={0}
                  step={15}
                  value={reminderMinutesBefore}
                  onChange={(e) => setReminderMinutesBefore(Number(e.target.value))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Notes</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Instructions or batch references..."
                className="w-full px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
            </div>

            <button
              type="submit"
              className="btn-primary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl active:scale-[0.97]"
            >
              <Plus className="w-4 h-4" />
              Add Task &amp; Sync Calendar
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
