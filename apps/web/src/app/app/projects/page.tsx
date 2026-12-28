"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, FolderKanban, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Progress, Select, Skeleton } from "@/components/ui";
import { api, errorMessage, queryString } from "@/lib/api";
import { hasAnyPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, statusLabel, statusTone } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import type { Paginated, ProjectBrief } from "@/lib/types";

export default function ProjectsPage() {
  const user = useAuthStore((s) => s.user);
  const [statusFilter, setStatusFilter] = useQueryParam("status", "");
  const [incubationFilter, setIncubationFilter] = useQueryParam("incubation_status", "");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["projects", "list", statusFilter, incubationFilter, appliedSearch, page],
    queryFn: () =>
      api.get<Paginated<ProjectBrief>>(
        `/projects${queryString({
          status: statusFilter || undefined,
          incubation_status: incubationFilter || undefined,
          q: appliedSearch || undefined,
          page,
          page_size: 12,
        })}`,
      ),
    retry: 0,
  });

  const canPropose = Boolean(user?.student_profile) || hasAnyPerm(user, ["projects:review"]);
  const projects = query.data?.items ?? [];
  const pages = query.data?.pages ?? 0;

  function applySearch() {
    setAppliedSearch(search.trim());
    setPage(1);
  }

  return (
    <div>
      <PageHeader
        eyebrow="Projects"
        title="Innovation projects"
        description="Every approved idea becomes a project workspace with a 10-stage roadmap, supervision, assessments and incubation readiness."
        actions={
          canPropose ? (
            <Link href="/app/ideas/new">
              <Button>
                <Plus className="h-4 w-4" /> Propose an idea
              </Button>
            </Link>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applySearch();
            }}
            placeholder="Search title, code or summary…"
            className="pl-9"
          />
        </div>
        <Button variant="outline" onClick={applySearch}>
          Search
        </Button>
        <Select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-44"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="on_hold">On hold</option>
          <option value="archived">Archived</option>
        </Select>
        <Select
          value={incubationFilter}
          onChange={(e) => {
            setIncubationFilter(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-48"
        >
          <option value="">All incubation states</option>
          <option value="not_applied">Not applied</option>
          <option value="applied">Applied</option>
          <option value="under_review">Under review</option>
          <option value="recommended">Recommended</option>
          <option value="incubating">Incubating</option>
          <option value="rejected">Rejected</option>
        </Select>
      </div>

      {query.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : projects.length === 0 ? (
        <EmptyState
          title="No projects found"
          description={
            appliedSearch || statusFilter || incubationFilter
              ? "Try clearing the filters or searching for a different keyword."
              : "When a student idea is approved, a project workspace is created here with its full stage roadmap."
          }
          action={
            canPropose ? (
              <Link href="/app/ideas/new">
                <Button>
                  <Plus className="h-4 w-4" /> Create an idea
                </Button>
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => (
              <Card key={p.id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <span className="rounded bg-navy-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-700">
                    {p.project_code}
                  </span>
                  <Badge tone={statusTone(p.status)}>{statusLabel(p.status)}</Badge>
                </div>
                <Link href={`/app/projects/${p.id}`} className="mt-2.5 text-base font-bold leading-snug text-slate-900 hover:text-navy-700">
                  {p.title}
                </Link>
                <div className="mt-1 text-xs text-slate-500">
                  {p.category?.name ?? "Uncategorised"}
                  {p.department ? ` · ${p.department.name}` : ""}
                </div>
                <div className="mt-4">
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Stage {p.current_stage} · {statusLabel(p.stage_status)}
                    </span>
                    <span className="font-semibold text-slate-700">{Math.round(p.progress_percent ?? 0)}%</span>
                  </div>
                  <Progress value={p.progress_percent} />
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Badge tone={p.incubation_status === "incubating" ? "purple" : "neutral"}>
                    {statusLabel(p.incubation_status)}
                  </Badge>
                  {p.is_startup ? <Badge tone="info">Startup</Badge> : null}
                </div>
                <div className="mt-4 flex flex-1 items-end justify-between gap-2 border-t border-slate-100 pt-3">
                  <div className="min-w-0 text-xs text-slate-500">
                    <div className="truncate">Owner: {p.owner?.full_name ?? "Unassigned"}</div>
                    <div>Started {formatDate(p.start_date ?? p.created_at)}</div>
                  </div>
                  <Link href={`/app/projects/${p.id}`}>
                    <Button size="sm" variant="outline">
                      Open <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </Card>
            ))}
          </div>
          {pages > 1 ? (
            <div className="mt-5 flex items-center justify-between text-sm text-slate-600">
              <span>
                Page {page} of {pages} · {query.data?.total ?? 0} projects
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
