"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, Building2, FlaskConical, Rocket } from "lucide-react";
import Link from "next/link";

import { StartupCard } from "@/components/startup-card";
import { Alert, Card, EmptyState, PageLoader } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { formatDate, truncate } from "@/lib/format";
import type { Showcase } from "@/lib/types";

export default function ShowcasePage() {
  const query = useQuery({
    queryKey: ["public-showcase"],
    queryFn: () => api.get<Showcase>("/public/showcase", { auth: false }),
    retry: 0,
  });
  const data = query.data;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-950 text-white">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-200 hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to home
          </Link>
          <div className="mt-4 flex items-center gap-2 text-emerald-400">
            <Building2 className="h-5 w-5" />
            <span className="text-xs font-bold uppercase tracking-widest">Public innovation showcase</span>
          </div>
          <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
            {data?.institution ?? "African University of Science and Technology"}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-navy-200">
            Only opt-in public startups and completed, public projects are shown. Confidential ideas, unpublished work
            and student personal data are never included.
          </p>
          {data ? (
            <div className="mt-6 flex flex-wrap gap-2 text-xs font-semibold">
              {Object.entries(data.stats).map(([key, value]) => (
                <span key={key} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-navy-100">
                  {key.replace(/_/g, " ")}: <span className="text-white">{value}</span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        {query.isLoading ? <PageLoader label="Loading showcase…" /> : null}
        {query.isError ? <Alert tone="danger" title="Showcase unavailable">{errorMessage(query.error)}</Alert> : null}
        {data ? (
          <div className="space-y-12">
            <section>
              <div className="mb-4 flex items-center gap-2">
                <Rocket className="h-5 w-5 text-emerald-600" />
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">Public startups</h2>
              </div>
              {data.startups.length === 0 ? (
                <EmptyState title="No public startups yet" description="Startups appear here once founders opt in to a public listing." />
              ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {data.startups.map((s) => (
                    <StartupCard key={s.id} startup={s} />
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-4 flex items-center gap-2">
                <FlaskConical className="h-5 w-5 text-emerald-600" />
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">Completed public innovations</h2>
              </div>
              {data.innovations.length === 0 ? (
                <EmptyState title="No public innovations yet" description="Completed projects marked public will be featured here." />
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {data.innovations.map((p) => (
                    <Card key={p.project_code} className="p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">{p.project_code}</div>
                          <h3 className="mt-0.5 text-base font-bold text-slate-900">{p.title}</h3>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <BadgeCheck className="h-3.5 w-3.5" /> {p.stages_completed}/10 stages
                        </span>
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">{truncate(p.summary, 260) || "No summary."}</p>
                      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                        <span>{p.department ?? "—"}</span>
                        <span>{p.category ?? "General"}</span>
                        <span>Team of {p.team_size}</span>
                        {p.completed_at ? <span>Completed {formatDate(p.completed_at)}</span> : null}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {data.notes.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-500">
                {data.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}
