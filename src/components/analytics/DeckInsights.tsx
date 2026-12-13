import { duration } from "./duration";
import { useState, type ReactNode } from "react";
import { ChevronDown, Users } from "lucide-react";
import type { DeckPageStats } from "../../types";
import type { VisitorSignal } from "../../services/interestSignalService";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { InterestSignalBadge } from "../dashboard/InterestSignalBadge";

export const panel = "min-w-0 rounded-card border border-ui-border bg-ui-surface shadow-[var(--ui-shadow-surface)]";
export const muted = "text-[13px] leading-5 text-ui-muted";

export function SectionTitle({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-ui-primary/10 text-ui-primary">{icon}</span>
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className={muted}>{detail}</p>
      </div>
    </div>
  );
}

export function MetricBar({ label, fraction, value, detail, warning }: {
  label: string; fraction: number; value: string; detail?: string; warning?: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(4rem,1fr)_3fr_minmax(4rem,auto)] items-center gap-3 py-3 text-sm sm:gap-5">
      <span className="break-words font-medium">{label}</span>
      <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-ui-border/60">
        <div className={cn("h-full rounded-full", warning ? "bg-ui-warning" : "bg-ui-primary")}
          style={{ width: `${Math.min(100, Math.max(0, fraction * 100))}%` }} />
      </div>
      <div className="text-right tabular-nums">
        <strong className="font-semibold">{value}</strong>
        {detail && <span className="block text-xs text-ui-muted">{detail}</span>}
      </div>
    </div>
  );
}

export function SlideChart({ stats, mode }: { stats: DeckPageStats[]; mode: "VISITS" | "TIME" | "DROPOFF" }) {
  if (!stats.length) return <p className={muted}>Slide activity will appear after the first view.</p>;
  const dropping = mode === "DROPOFF";
  const timing = mode === "TIME";
  const rows = stats.flatMap((slide, i) => {
    const next = stats[i + 1];
    const views = slide.total_views;
    if (dropping && (!next || next.page_number !== slide.page_number + 1 || !views)) return [];
    const loss = dropping ? Math.max(0, views - next.total_views) : 0;
    const average = views ? slide.total_time_seconds / views : 0;
    return [{
      label: dropping ? `Slide ${slide.page_number} → ${next.page_number}` : `Slide ${slide.page_number}`,
      amount: dropping ? loss / views : timing ? average : views,
      value: dropping ? `${(loss / views * 100).toFixed(1)}%` : timing ? duration(average) : views.toLocaleString(),
      detail: dropping ? `${views} → ${next.total_views} views` : timing ? `${views} views` : undefined,
    }];
  });
  if (!rows.length) return <p className={muted}>Drop-off needs views on consecutive slides.</p>;
  const highest = rows.reduce((a, b) => b.amount > a.amount ? b : a);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{dropping ? "Decrease in views between slides" : timing ? "Average time per slide view" : "Slide views, including repeat visits"}</p>
        {highest.amount > 0 && rows.length > 1 && (
          <p className="rounded-md bg-ui-subtle px-2.5 py-1 text-xs font-medium">
            {dropping ? "Largest drop" : timing ? "Longest average" : "Most viewed"} · {highest.label} · {highest.value}
          </p>
        )}
      </div>
      <div className="max-h-96 divide-y divide-ui-border overflow-y-auto">
        {rows.map(row => <MetricBar key={row.label} {...row} warning={dropping} fraction={dropping ? row.amount : row.amount / (highest.amount || 1)} />)}
      </div>
      {dropping && <p className={muted}>This compares view counts. It cannot tell which visitors stopped reading.</p>}
    </div>
  );
}

export function VisitorActivity({ visitors, loading }: { visitors: VisitorSignal[]; loading: boolean }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [engagedOnly, setEngagedOnly] = useState(false);
  const [limit, setLimit] = useState(8);
  const visible = engagedOnly ? visitors.filter(v => v.isEngaged) : visitors;
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <SectionTitle icon={<Users size={18} />} title="Visitor signals" detail="A visitor is engaged when they trigger at least one signal." />
        <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium">
          <input type="checkbox" className="size-4 accent-ui-primary" checked={engagedOnly}
            onChange={event => { setEngagedOnly(event.target.checked); setLimit(8); }} />
          Engaged only
        </label>
      </div>
      {loading || !visible.length ? (
        <p className={cn(muted, "px-5 pb-6")}>{loading ? "Loading visitors…" : engagedOnly ? "No visitors have triggered a signal yet." : "No visitors yet."}</p>
      ) : visible.slice(0, limit).map(visitor => {
        const open = expanded === visitor.visitorId;
        const maxTime = Math.max(1, ...visitor.slideBreakdown.map(slide => slide.time));
        const name = visitor.viewerEmail || `Visitor ${visitors.indexOf(visitor) + 1}`;
        return (
          <div key={visitor.visitorId} className="border-t border-ui-border">
            <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : visitor.visitorId)}
              className={cn("flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-focus sm:px-5", open && "bg-ui-subtle")}>
              <span className="hidden size-9 shrink-0 items-center justify-center rounded-full bg-ui-primary/10 text-sm font-semibold text-ui-primary sm:flex">{visitor.viewerEmail?.[0]?.toUpperCase() || <Users size={16} />}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold" title={name}>{name}</span>
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-ui-muted">
                  <span>{visitor.totalVisits} slide {visitor.totalVisits === 1 ? "view" : "views"}</span>
                  <span>{duration(visitor.totalTime)} total</span>
                  <span>{visitor.distinctDays} {visitor.distinctDays === 1 ? "day" : "days"}</span>
                </span>
                {!open && visitor.signals.length > 0 && (
                  <InterestSignalBadge signal={visitor.signals[0]} className="mt-2" />
                )}
              </span>
              <span className="shrink-0 text-right text-xs font-medium tabular-nums">
                {visitor.signals.length} {visitor.signals.length === 1 ? "signal" : "signals"}
                <span aria-hidden="true" className="mt-1.5 flex gap-1">
                  {[1,2,3,4,5].map(n => <span key={n} className={cn("h-1 w-2.5 rounded-full", n <= visitor.signals.length ? "bg-ui-primary" : "bg-ui-border")} />)}
                </span>
              </span>
              <ChevronDown size={17} className={cn("shrink-0 text-ui-muted transition-transform", open && "rotate-180")} />
            </button>
            {open && (
              <div className="flex flex-col gap-3 bg-ui-subtle px-4 pb-4 sm:px-5">
                <p className="break-all text-sm font-medium sm:hidden">{name}</p>
                {visitor.signals.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {visitor.signals.map(signal => <InterestSignalBadge key={signal} signal={signal} />)}
                  </div>
                )}
                <div className="rounded-lg border border-ui-border bg-ui-surface px-4 pt-3">
                  <h3 className="text-sm font-semibold">Total time per slide</h3>
                  {visitor.slideBreakdown.map(slide => <MetricBar key={slide.page} label={`Slide ${slide.page}`} fraction={slide.time / maxTime} value={duration(slide.time)} />)}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {visible.length > 8 && (
        <div className="flex items-center justify-between border-t border-ui-border p-4">
          <span className={muted}>{Math.min(limit, visible.length)} of {visible.length} visitors</span>
          <Button variant="outline" size="sm" className="text-ui-text hover:text-ui-text" onClick={() => setLimit(limit < visible.length ? limit + 8 : 8)}>{limit < visible.length ? "Show more" : "Show fewer"}</Button>
        </div>
      )}
    </section>
  );
}
