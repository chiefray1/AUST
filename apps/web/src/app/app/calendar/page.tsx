"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  Flag,
  RefreshCw,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Skeleton } from "@/components/ui";
import { api, errorMessage, queryString } from "@/lib/api";
import { formatDate, formatDateTime, statusLabel, statusTone, titleCase } from "@/lib/format";
import type { CalendarItem, CalendarResponse } from "@/lib/types";

function ymd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

const KIND_META: Record<string, { label: string; icon: React.ReactNode; tone: "info" | "success" | "warn" | "danger" | "purple" | "neutral" }> = {
  assignment: { label: "Assignment", icon: <ClipboardList className="h-3.5 w-3.5" />, tone: "info" },
  milestone: { label: "Milestone", icon: <Flag className="h-3.5 w-3.5" />, tone: "warn" },
  session: { label: "Mentorship", icon: <Users className="h-3.5 w-3.5" />, tone: "purple" },
  mentorship_session: { label: "Mentorship", icon: <Users className="h-3.5 w-3.5" />, tone: "purple" },
  funding_deadline: { label: "Funding deadline", icon: <Banknote className="h-3.5 w-3.5" />, tone: "success" },
  funding: { label: "Funding", icon: <Banknote className="h-3.5 w-3.5" />, tone: "success" },
  stage: { label: "Stage", icon: <Flag className="h-3.5 w-3.5" />, tone: "warn" },
};

function kindMeta(kind: string) {
  return (
    KIND_META[kind] ?? {
      label: titleCase(kind),
      icon: <Bell className="h-3.5 w-3.5" />,
      tone: "neutral" as const,
    }
  );
}

export default function CalendarPage() {
  const today = useMemo(() => new Date(), []);
  const [startDate, setStartDate] = useState(ymd(today));
  const [endDate, setEndDate] = useState(ymd(addDays(today, 60)));
  const [includeFunding, setIncludeFunding] = useState(true);

  const startIso = useMemo(() => new Date(`${startDate}T00:00:00`).toISOString(), [startDate]);
  const endIso = useMemo(() => new Date(`${endDate}T23:59:59`).toISOString(), [endDate]);

  const calendarQuery = useQuery({
    queryKey: ["calendar", startIso, endIso, includeFunding],
    queryFn: () =>
      api.get<CalendarResponse>(
        `/me/calendar${queryString({ start: startIso, end: endIso, include_funding: includeFunding })}`,
      ),
    retry: 0,
  });

  function shiftWindow(days: number) {
    setStartDate(ymd(addDays(new Date(`${startDate}T00:00:00`), days)));
    setEndDate(ymd(addDays(new Date(`${endDate}T00:00:00`), days)));
  }

  function preset(days: number) {
    const now = new Date();
    setStartDate(ymd(now));
    setEndDate(ymd(addDays(now, days)));
  }

  const items = calendarQuery.data?.items ?? [];
  const grouped = useMemo(() => {
    const sorted = [...items].sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime());
    const map = new Map<string, CalendarItem[]>();
    for (const item of sorted) {
      const key = ymd(new Date(item.due_at));
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [items]);

  const todayKey = ymd(new Date());

  return (
    <div>
      <PageHeader
        eyebrow="Planning"
        title="Calendar"
        description="Assignments, milestones, mentorship sessions and funding deadlines from across your projects in one schedule."
        actions={
          <Button variant="outline" onClick={() => calendarQuery.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <Card className="mb-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="cal-start">
              From
            </label>
            <Input id="cal-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="cal-end">
              To
            </label>
            <Input id="cal-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => preset(14)}>
              Next 14 days
            </Button>
            <Button size="sm" variant="outline" onClick={() => preset(60)}>
              Next 60 days
            </Button>
            <Button size="sm" variant="outline" onClick={() => preset(120)}>
              Next 120 days
            </Button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => shiftWindow(-30)} aria-label="Previous 30 days">
              <ChevronLeft className="h-4 w-4" /> 30d
            </Button>
            <Button size="sm" variant="ghost" onClick={() => shiftWindow(30)} aria-label="Next 30 days">
              30d <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3">
          <label className="inline-flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={includeFunding}
              onChange={(e) => setIncludeFunding(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Include funding deadlines
          </label>
          {calendarQuery.data ? (
            <span className="text-xs text-slate-500">{calendarQuery.data.count} scheduled item(s) in this window</span>
          ) : null}
          {calendarQuery.data ? (
            <div className="ml-auto flex flex-wrap gap-1.5">
              {Object.entries(calendarQuery.data.counts ?? {})
                .filter(([, n]) => n > 0)
                .map(([kind, n]) => (
                  <Badge key={kind} tone={kindMeta(kind).tone}>
                    {kindMeta(kind).label}: {n}
                  </Badge>
                ))}
            </div>
          ) : null}
        </div>
      </Card>

      {calendarQuery.isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : calendarQuery.isError ? (
        <ErrorState message={errorMessage(calendarQuery.error)} onRetry={() => calendarQuery.refetch()} />
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-7 w-7" />}
          title="Nothing scheduled in this window"
          description="Upcoming assignment due dates, stage milestones, mentorship sessions and funding deadlines appear here. Try widening the date range."
        />
      ) : (
        <div className="space-y-5">
          {grouped.map(([day, dayItems]) => {
            const isToday = day === todayKey;
            return (
              <section key={day}>
                <div className="mb-2 flex items-center gap-2">
                  <h2 className={`text-sm font-bold ${isToday ? "text-emerald-700" : "text-slate-700"}`}>
                    {formatDate(day)}
                  </h2>
                  {isToday ? <Badge tone="success">Today</Badge> : null}
                  <span className="text-xs text-slate-400">{dayItems.length} item(s)</span>
                </div>
                <div className="space-y-2">
                  {dayItems.map((item) => {
                    const meta = kindMeta(item.kind);
                    const projectHref =
                      item.project_id != null
                        ? `/app/projects/${item.project_id}${
                            item.kind === "assignment" ? "?tab=assignments" : item.kind === "milestone" ? "?tab=roadmap" : item.kind === "session" || item.kind === "mentorship_session" ? "?tab=sessions" : ""
                          }`
                        : null;
                    const href = projectHref || item.link || null;
                    const projectDue = item.link && /^\/|^https?:\/\//.test(item.link);
                    return (
                      <Card key={`${item.kind}-${item.id}`} className="flex flex-wrap items-start justify-between gap-3 p-4">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            meta.tone === "info"
                              ? "bg-sky-50 text-sky-700"
                              : meta.tone === "warn"
                                ? "bg-amber-50 text-amber-700"
                                : meta.tone === "purple"
                                  ? "bg-violet-50 text-violet-700"
                                  : meta.tone === "success"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-slate-100 text-slate-600"
                          }`}>
                            {meta.icon}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              {item.status ? <Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge> : null}
                            </div>
                            <h3 className="mt-1 text-sm font-bold text-slate-900">{item.title}</h3>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                              <span>{formatDateTime(item.due_at)}</span>
                              {item.project_code ? (
                                <span className="font-mono text-[11px] text-navy-700">
                                  {item.project_code}
                                  {item.project_title ? ` · ${item.project_title}` : ""}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {projectHref ? (
                            <Link href={projectHref}>
                              <Button size="sm" variant="outline">
                                Open project
                              </Button>
                            </Link>
                          ) : href && projectDue ? (
                            <a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                              <Button size="sm" variant="outline">
                                <ExternalLink className="h-3.5 w-3.5" /> Open
                              </Button>
                            </a>
                          ) : null}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
