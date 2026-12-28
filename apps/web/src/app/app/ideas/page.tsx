"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Lightbulb, Plus, Search, ShieldQuestion } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Badge, Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Tabs } from "@/components/ui";
import { api, errorMessage, queryString } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, statusLabel, statusTone } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import type { Idea, Paginated } from "@/lib/types";

export default function IdeasPage() {
  const user = useAuthStore((s) => s.user);
  const isStudent = Boolean(user?.student_profile);
  const canReview = hasPerm(user, "projects:review");
  const [initialTab, setInitialTab] = useQueryParam("tab", isStudent || !canReview ? "mine" : "review");
  const tab = initialTab === "review" && canReview ? "review" : "mine";
  const [statusFilter, setStatusFilter] = useQueryParam("status", "");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");

  const mineQuery = useQuery({
    queryKey: ["ideas", "mine"],
    queryFn: () => api.get<Idea[]>("/ideas/mine"),
    enabled: tab === "mine",
    retry: 0,
  });
  const reviewQuery = useQuery({
    queryKey: ["ideas", "review", statusFilter, page],
    queryFn: () => api.get<Paginated<Idea>>(`/ideas${queryString({ status: statusFilter || undefined, page, page_size: 12 })}`),
    enabled: tab === "review" && canReview,
    retry: 0,
  });

  const mine = useMemo(() => {
    const items = mineQuery.data ?? [];
    const needle = search.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((i) => i.title.toLowerCase().includes(needle) || (i.problem_statement ?? "").toLowerCase().includes(needle));
  }, [mineQuery.data, search]);

  const reviewItems = reviewQuery.data?.items ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Innovation pipeline"
        title="Ideas"
        description={
          tab === "mine"
            ? "Draft, submit and track your innovation ideas. Only you and authorised reviewers can see confidential ideas."
            : "Review submitted ideas within your permission scope and provide a decision with notes."
        }
        actions={
          isStudent ? (
            <Link href="/app/ideas/new">
              <Button>
                <Plus className="h-4 w-4" /> New idea
              </Button>
            </Link>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={(v) => setInitialTab(v)}
          items={[
            { value: "mine", label: "My ideas", hidden: !isStudent && !canReview },
            { value: "review", label: "Review queue", count: reviewQuery.data?.total, hidden: !canReview },
          ]}
        />
        {tab === "mine" ? (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search my ideas…" className="pl-9" />
          </div>
        ) : (
          <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="w-full sm:w-56">
            <option value="">All submitted ideas</option>
            <option value="submitted">Submitted (awaiting decision)</option>
            <option value="changes_requested">Changes requested</option>
            <option value="approved">Approved</option>
          </Select>
        )}
      </div>

      {tab === "mine" ? (
        mineQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-40" />
            ))}
          </div>
        ) : mineQuery.isError ? (
          <ErrorState message={errorMessage(mineQuery.error)} onRetry={() => mineQuery.refetch()} />
        ) : mine.length === 0 ? (
          <EmptyState
            title={search ? "No ideas match your search" : "You have not created an idea yet"}
            description={
              search
                ? "Try a different keyword."
                : "Frame your problem, proposed solution and target audience. When you submit an idea, reviewers assess it and an approved idea becomes a 10-stage project."
            }
            action={
              isStudent ? (
                <Link href="/app/ideas/new">
                  <Button>
                    <Lightbulb className="h-4 w-4" /> Create an idea
                  </Button>
                </Link>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {mine.map((idea) => (
              <IdeaCard key={idea.id} idea={idea} showOwner={false} />
            ))}
          </div>
        )
      ) : reviewQuery.isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : reviewQuery.isError ? (
        <ErrorState message={errorMessage(reviewQuery.error)} onRetry={() => reviewQuery.refetch()} />
      ) : reviewItems.length === 0 ? (
        <EmptyState
          title="Nothing in the review queue"
          description={statusFilter ? "Try clearing the status filter." : "Submitted ideas from students in your scope will appear here."}
        />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {reviewItems.map((idea) => (
              <IdeaCard key={idea.id} idea={idea} showOwner />
            ))}
          </div>
          <Pagination page={page} pages={reviewQuery.data?.pages ?? 0} total={reviewQuery.data?.total ?? 0} onChange={setPage} />
        </>
      )}
    </div>
  );
}

function IdeaCard({ idea, showOwner }: { idea: Idea; showOwner: boolean }) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(idea.status)}>{statusLabel(idea.status)}</Badge>
            <span className="text-xs text-slate-500">{idea.category?.name ?? "Uncategorised"}</span>
          </div>
          <Link href={`/app/ideas/${idea.id}`} className="mt-2 block text-base font-bold leading-snug text-slate-900 hover:text-navy-700">
            {idea.title}
          </Link>
        </div>
        <Link href={`/app/ideas/${idea.id}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Open idea">
          <ArrowUpRight className="h-4 w-4" />
        </Link>
      </div>
      {idea.problem_statement ? (
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{idea.problem_statement}</p>
      ) : (
        <p className="mt-2 text-sm italic text-slate-400">Problem statement not written yet.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        {showOwner && idea.submitted_by ? <span>{idea.submitted_by.full_name}</span> : null}
        <span>{idea.visibility.replace(/_/g, " ")}</span>
        <span>{idea.is_team ? "Team idea" : "Individual idea"}</span>
        <span>Updated {formatDate(idea.updated_at)}</span>
      </div>
      {idea.review_notes ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
          <ShieldQuestion className="mr-1 inline h-3.5 w-3.5" />
          <strong>Reviewer notes:</strong> {idea.review_notes}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link href={`/app/ideas/${idea.id}`}>
          <Button size="sm" variant="outline">
            {showOwner ? "Review idea" : idea.status === "draft" || idea.status === "changes_requested" ? "Continue editing" : "View details"}
          </Button>
        </Link>
        {idea.project ? (
          <Link href={`/app/projects/${idea.project.id}`}>
            <Button size="sm" variant="secondary">
              Open project workspace
            </Button>
          </Link>
        ) : null}
      </div>
    </Card>
  );
}

function Pagination({ page, pages, total, onChange }: { page: number; pages: number; total: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-5 flex items-center justify-between gap-3 text-sm text-slate-600">
      <span>
        Page {page} of {pages} · {total} ideas
      </span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}
