"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CheckCircle2,
  Gauge,
  Plus,
  Rocket,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDate, formatDateTime, formatMoney, statusLabel, statusTone } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type {
  FundingApplication,
  FundingOpportunity,
  IncubationApplication,
  Paginated,
  ProjectBrief,
} from "@/lib/types";

type Tab = "applications" | "opportunities" | "funding";

export default function IncubationPage() {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");
  const tab: Tab = requestedTab === "applications" || requestedTab === "opportunities" || requestedTab === "funding"
    ? requestedTab
    : "applications";
  const setTab = (next: Tab) => setRequestedTab(next === "applications" ? "" : next);
  const [statusFilter, setStatusFilter] = useState("");

  const [newAppOpen, setNewAppOpen] = useState(false);
  const [newOppOpen, setNewOppOpen] = useState(false);
  const [applyOpp, setApplyOpp] = useState<FundingOpportunity | null>(null);
  const [recommending, setRecommending] = useState<IncubationApplication | null>(null);
  const [recommendNotes, setRecommendNotes] = useState("");
  const [deciding, setDeciding] = useState<{ app: IncubationApplication; decision: "approved" | "rejected" } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [decisionCohort, setDecisionCohort] = useState("");
  const [decidingFunding, setDecidingFunding] = useState<{ fa: FundingApplication; decision: "approved" | "rejected" } | null>(null);
  const [fundingNotes, setFundingNotes] = useState("");
  const [fundingApproved, setFundingApproved] = useState("");

  const canReview = hasPerm(user, "incubation:review") || hasPerm(user, "incubation:decide");
  const canDecide = hasPerm(user, "incubation:decide");
  const canManageFunding = hasPerm(user, "incubation:manage_funding");

  const appsQuery = useQuery({
    queryKey: ["incubation-applications"],
    queryFn: () => api.get<IncubationApplication[]>("/incubation/applications"),
    retry: 0,
  });
  const oppsQuery = useQuery({
    queryKey: ["funding-opportunities", canManageFunding],
    queryFn: () =>
      api.get<FundingOpportunity[]>(`/funding-opportunities${canManageFunding ? "?include_inactive=true" : ""}`),
    enabled: tab === "opportunities" || tab === "funding",
    retry: 0,
  });
  const fundingAppsQuery = useQuery({
    queryKey: ["funding-applications"],
    queryFn: () => api.get<FundingApplication[]>("/funding-applications"),
    enabled: tab === "funding",
    retry: 0,
  });
  const projectsQuery = useQuery({
    queryKey: ["projects", "list", "mine-incubation"],
    queryFn: () => api.get<Paginated<ProjectBrief>>("/projects?page=1&page_size=50"),
    retry: 0,
  });

  const applications = appsQuery.data ?? [];
  const filteredApps = statusFilter ? applications.filter((a) => a.status === statusFilter) : applications;
  const opportunities = oppsQuery.data ?? [];
  const fundingApps = fundingAppsQuery.data ?? [];
  const projects = projectsQuery.data?.items ?? [];

  const eligibleProjects = useMemo(() => {
    return projects.filter((p) => {
      if (!canReview) return p.current_stage >= 8 || ["completed", "incubated"].includes(p.status);
      return true;
    });
  }, [projects, canReview]);

  function canManageApp(a: IncubationApplication): boolean {
    if (canReview) return true;
    if (a.submitted_by_id === user?.id) return true;
    const p = projects.find((row) => row.id === a.project_id);
    return Boolean(p && p.owner?.id === user?.id);
  }

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["incubation-applications"] });
    await queryClient.invalidateQueries({ queryKey: ["funding-applications"] });
    await queryClient.invalidateQueries({ queryKey: ["funding-opportunities"] });
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
  }

  async function createApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload = {
      project_id: String(fd.get("project_id") || ""),
      motivation: String(fd.get("motivation") || "").trim(),
      readiness_summary: String(fd.get("readiness_summary") || "").trim() || null,
      cohort: String(fd.get("cohort") || "").trim() || null,
    };
    const ok = await run(async () => {
      await api.post("/incubation/applications", payload);
      form.reset();
      setNewAppOpen(false);
      await refresh();
    }, "Incubation application draft created.");
    if (!ok) return;
  }

  async function submitApplication(app: IncubationApplication) {
    await run(async () => {
      await api.post(`/incubation/applications/${app.id}/submit`);
      await refresh();
    }, "Application submitted for review.");
  }

  async function assessReadiness(app: IncubationApplication) {
    await run(async () => {
      await api.post<IncubationApplication>(`/incubation/applications/${app.id}/readiness`);
      await refresh();
    }, "Readiness assessment refreshed.");
  }

  async function recommendApplication() {
    if (!recommending) return;
    const ok = await run(async () => {
      await api.post(`/incubation/applications/${recommending.id}/recommend`, { notes: recommendNotes.trim() || null });
      await refresh();
    }, "Application recommended for incubation decision.");
    if (ok) {
      setRecommending(null);
      setRecommendNotes("");
    }
  }

  async function decideApplication() {
    if (!deciding) return;
    if (deciding.decision === "rejected" && decisionNotes.trim().length < 3) {
      toast.error("Provide a reason when rejecting an application.");
      return;
    }
    const ok = await run(async () => {
      await api.post(`/incubation/applications/${deciding.app.id}/decision`, {
        decision: deciding.decision,
        notes: decisionNotes.trim() || null,
        cohort: decisionCohort.trim() || null,
      });
      await refresh();
    }, deciding.decision === "approved" ? "Application approved for incubation." : "Application rejected.");
    if (ok) {
      setDeciding(null);
      setDecisionNotes("");
      setDecisionCohort("");
    }
  }

  async function createOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const amountMin = String(fd.get("amount_min") || "").trim();
    const amountMax = String(fd.get("amount_max") || "").trim();
    const deadline = String(fd.get("deadline") || "").trim();
    const payload = {
      title: String(fd.get("title") || "").trim(),
      provider: String(fd.get("provider") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      eligibility: String(fd.get("eligibility") || "").trim() || null,
      amount_min: amountMin ? Number(amountMin) : null,
      amount_max: amountMax ? Number(amountMax) : null,
      currency: String(fd.get("currency") || "NGN").trim().toUpperCase(),
      deadline: deadline || null,
      application_url: String(fd.get("application_url") || "").trim() || null,
      is_active: true,
    };
    const ok = await run(async () => {
      await api.post("/funding-opportunities", payload);
      form.reset();
      setNewOppOpen(false);
      await refresh();
    }, "Funding opportunity published.");
    if (!ok) return;
  }

  async function toggleOpportunity(opp: FundingOpportunity) {
    await run(async () => {
      await api.patch(`/funding-opportunities/${opp.id}`, { is_active: !opp.is_active });
      await refresh();
    }, opp.is_active ? "Opportunity deactivated." : "Opportunity activated.");
  }

  async function applyForFunding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!applyOpp) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    const amount = String(fd.get("amount_requested") || "").trim();
    const payload = {
      project_id: String(fd.get("project_id") || ""),
      amount_requested: amount ? Number(amount) : null,
      summary: String(fd.get("summary") || "").trim(),
      document_ids: [],
    };
    const ok = await run(async () => {
      await api.post(`/funding-opportunities/${applyOpp.id}/apply`, payload);
      form.reset();
      setApplyOpp(null);
      await refresh();
      setTab("funding");
    }, "Funding application submitted.");
    if (!ok) return;
  }

  async function decideFunding() {
    if (!decidingFunding) return;
    if (decidingFunding.decision === "rejected" && fundingNotes.trim().length < 3) {
      toast.error("Provide a reason when rejecting a funding application.");
      return;
    }
    const payload: Record<string, unknown> = {
      decision: decidingFunding.decision,
      notes: fundingNotes.trim() || null,
    };
    if (decidingFunding.decision === "approved" && fundingApproved.trim()) payload.amount_approved = Number(fundingApproved);
    const ok = await run(async () => {
      await api.post(`/funding-applications/${decidingFunding.fa.id}/decision`, payload);
      await refresh();
    }, "Funding application decided.");
    if (ok) {
      setDecidingFunding(null);
      setFundingNotes("");
      setFundingApproved("");
    }
  }

  const tabs = [
    { value: "applications", label: "Incubation applications", count: applications.length },
    { value: "opportunities", label: "Funding opportunities", count: opportunities.length },
    { value: "funding", label: "Funding applications", count: fundingApps.length },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Venture development"
        title="Incubation & funding"
        description="Apply for university incubation once your project reaches Stage 8, track readiness with transparent evidence, and connect your team to funding opportunities."
        actions={
          tab === "applications" ? (
            <Button onClick={() => setNewAppOpen(true)}>
              <Plus className="h-4 w-4" /> New application
            </Button>
          ) : tab === "opportunities" && canManageFunding ? (
            <Button onClick={() => setNewOppOpen(true)}>
              <Plus className="h-4 w-4" /> Add opportunity
            </Button>
          ) : undefined
        }
      />

      <Tabs items={tabs} value={tab} onChange={(v) => setTab(v as Tab)} className="mb-5" />

      {tab === "applications" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full sm:w-52">
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="submitted">Submitted</option>
              <option value="under_review">Under review</option>
              <option value="recommended">Recommended</option>
              <option value="approved">Approved</option>
              <option value="incubating">Incubating</option>
              <option value="rejected">Rejected</option>
              <option value="withdrawn">Withdrawn</option>
            </Select>
            <span className="text-xs text-slate-500">
              Applications open at Stage 8. Readiness is evidence-based and refreshed automatically on submission.
            </span>
          </div>

          {appsQuery.isLoading ? (
            <div className="space-y-3">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-44" />
              ))}
            </div>
          ) : appsQuery.isError ? (
            <ErrorState message={errorMessage(appsQuery.error)} onRetry={() => appsQuery.refetch()} />
          ) : filteredApps.length === 0 ? (
            <EmptyState
              title={applications.length === 0 ? "No incubation applications yet" : "No applications match this status"}
              description={
                applications.length === 0
                  ? "When your project reaches Stage 8, you can create an incubation application, submit it with evidence of traction and readiness, and request a review."
                  : "Try another status filter."
              }
            />
          ) : (
            filteredApps.map((a) => {
              const readiness = a.readiness_assessment ?? {};
              const components = readiness.components ?? [];
              const manage = canManageApp(a);
              return (
                <Card key={a.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-navy-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-700">
                          {a.project?.project_code ?? "Project"}
                        </span>
                        <Link href={`/app/projects/${a.project_id}`} className="text-base font-bold text-slate-900 hover:text-navy-700">
                          {a.project?.title ?? "Project"}
                        </Link>
                        <Badge tone={statusTone(a.status)}>{statusLabel(a.status)}</Badge>
                        {a.project ? <Badge tone="info">Stage {a.project.current_stage}</Badge> : null}
                        {a.cohort ? <Badge tone="purple">Cohort: {a.cohort}</Badge> : null}
                      </div>
                      <div className="mt-1.5 text-xs text-slate-500">
                        Applicant: {a.submitted_by?.full_name ?? "—"} · Created {formatDateTime(a.created_at)}
                        {a.submitted_by ? "" : ""}
                      </div>
                      {a.motivation ? (
                        <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-700">{a.motivation}</p>
                      ) : null}
                      {a.readiness_summary ? (
                        <div className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                          <span className="font-bold uppercase tracking-wide text-slate-400">Readiness summary: </span>
                          <span className="whitespace-pre-line">{a.readiness_summary}</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="w-full max-w-xs">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                            <Gauge className="h-3.5 w-3.5" /> Readiness
                          </span>
                          <span className="text-lg font-extrabold text-navy-900">
                            {a.readiness_score != null ? `${Math.round(a.readiness_score)}%` : "—"}
                          </span>
                        </div>
                        <Progress value={a.readiness_score ?? 0} className="mt-2" />
                        {readiness.level ? (
                          <div className="mt-1.5 text-xs text-slate-500">
                            Level: <span className="font-semibold text-slate-700">{statusLabel(readiness.level)}</span>
                          </div>
                        ) : null}
                        {components.length > 0 ? (
                          <div className="mt-3 space-y-1.5">
                            {components.map((c) => (
                              <div key={c.key} className="text-[11px]">
                                <div className="flex items-center justify-between gap-2 text-slate-600">
                                  <span>{c.label}</span>
                                  <span className="font-semibold">
                                    {Math.round(c.score)}/{Math.round(c.weight)}
                                  </span>
                                </div>
                                <Progress value={c.weight ? (c.score / c.weight) * 100 : 0} className="mt-0.5 h-1" />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-[11px] text-slate-500">
                            Readiness has not been assessed yet. Submit the application or refresh the assessment.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {(a.recommendation_notes || a.decision_notes) && (
                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                      {a.recommendation_notes ? (
                        <Alert tone="info" title={`Recommended by ${a.recommended_by?.full_name ?? "reviewer"}`}>
                          {a.recommendation_notes}
                        </Alert>
                      ) : null}
                      {a.decision_notes ? (
                        <Alert tone={a.status === "rejected" ? "danger" : "success"} title={`Decision — ${statusLabel(a.status)}`}>
                          {a.decision_notes}
                          {a.decision_by ? <span className="block text-xs opacity-70">by {a.decision_by.full_name}</span> : null}
                        </Alert>
                      ) : null}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                    {["draft", "rejected"].includes(a.status) && manage ? (
                      <Button size="sm" variant="success" loading={busy} onClick={() => submitApplication(a)}>
                        <Send className="h-3.5 w-3.5" /> Submit application
                      </Button>
                    ) : null}
                    {["draft", "submitted", "under_review"].includes(a.status) && manage ? (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => assessReadiness(a)}>
                        <Sparkles className="h-3.5 w-3.5" /> Refresh readiness
                      </Button>
                    ) : null}
                    {["submitted", "under_review"].includes(a.status) && canReview ? (
                      <Button
                        size="sm"
                        loading={busy}
                        onClick={() => {
                          setRecommending(a);
                          setRecommendNotes("");
                        }}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" /> Recommend for approval
                      </Button>
                    ) : null}
                    {a.status === "recommended" && canDecide ? (
                      <>
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => {
                            setDeciding({ app: a, decision: "approved" });
                            setDecisionNotes("");
                            setDecisionCohort(a.cohort ?? "");
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve for incubation
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setDeciding({ app: a, decision: "rejected" });
                            setDecisionNotes("");
                            setDecisionCohort(a.cohort ?? "");
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </>
                    ) : null}
                    {a.document_ids.length > 0 ? (
                      <span className="text-xs text-slate-500">{a.document_ids.length} supporting document(s) attached</span>
                    ) : null}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      ) : null}

      {tab === "opportunities" ? (
        <div className="space-y-4">
          {oppsQuery.isLoading ? (
            <div className="grid gap-4 md:grid-cols-2">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-48" />
              ))}
            </div>
          ) : oppsQuery.isError ? (
            <ErrorState message={errorMessage(oppsQuery.error)} onRetry={() => oppsQuery.refetch()} />
          ) : opportunities.length === 0 ? (
            <EmptyState
              title="No funding opportunities yet"
              description={
                canManageFunding
                  ? "Publish grants, competitions and investor programmes so student teams can apply through the platform."
                  : "The innovation office has not published any funding opportunities yet. Check back soon."
              }
              action={
                canManageFunding ? (
                  <Button onClick={() => setNewOppOpen(true)}>
                    <Plus className="h-4 w-4" /> Add opportunity
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {opportunities.map((opp) => (
                <Card key={opp.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{opp.provider}</div>
                      <h3 className="mt-0.5 text-base font-bold text-slate-900">{opp.title}</h3>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone={opp.is_open ? "success" : "neutral"}>{opp.is_open ? "Open" : "Closed"}</Badge>
                      {!opp.is_active ? <Badge tone="danger">Inactive</Badge> : null}
                    </div>
                  </div>
                  {opp.description ? <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">{opp.description}</p> : null}
                  {opp.eligibility ? (
                    <div className="mt-2 text-xs text-slate-600">
                      <span className="font-bold text-slate-500">Eligibility: </span>
                      {opp.eligibility}
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    {(opp.amount_min != null || opp.amount_max != null) && (
                      <span className="inline-flex items-center gap-1">
                        <Banknote className="h-3.5 w-3.5" /> {formatMoney(opp.amount_min, opp.currency)} – {formatMoney(opp.amount_max, opp.currency)}
                      </span>
                    )}
                    {opp.deadline ? <span>Deadline: {formatDate(opp.deadline)}</span> : <span>Rolling deadline</span>}
                  </div>
                  <div className="mt-4 flex flex-1 flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                    {opp.is_open && opp.is_active ? (
                      <Button size="sm" onClick={() => setApplyOpp(opp)}>
                        <Send className="h-3.5 w-3.5" /> Apply with a project
                      </Button>
                    ) : null}
                    {opp.application_url ? (
                      <a
                        href={opp.application_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-navy-700 underline"
                      >
                        External link
                      </a>
                    ) : null}
                    {canManageFunding ? (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => toggleOpportunity(opp)}>
                        {opp.is_active ? "Deactivate" : "Activate"}
                      </Button>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === "funding" ? (
        <div className="space-y-4">
          {fundingAppsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : fundingAppsQuery.isError ? (
            <ErrorState message={errorMessage(fundingAppsQuery.error)} onRetry={() => fundingAppsQuery.refetch()} />
          ) : fundingApps.length === 0 ? (
            <EmptyState
              title="No funding applications yet"
              description="Browse funding opportunities and apply with your project once you have a validated solution."
              action={
                <Button variant="outline" onClick={() => setTab("opportunities")}>
                  View opportunities
                </Button>
              }
            />
          ) : (
            fundingApps.map((fa) => (
              <Card key={fa.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{fa.opportunity?.title ?? "Funding opportunity"}</span>
                      <Badge tone={statusTone(fa.status)}>{statusLabel(fa.status)}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {fa.opportunity?.provider ?? ""} · Project: {fa.project?.project_code} {fa.project?.title ?? ""} · Submitted{" "}
                      {formatDateTime(fa.created_at)}
                    </div>
                    <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">{fa.summary}</p>
                    <div className="mt-2 text-xs text-slate-600">
                      Requested:{" "}
                      {fa.amount_requested != null
                        ? formatMoney(fa.amount_requested, fa.opportunity?.currency ?? "NGN")
                        : "Not specified"}
                      {fa.amount_approved != null
                        ? ` · Approved: ${formatMoney(fa.amount_approved, fa.opportunity?.currency ?? "NGN")}`
                        : ""}
                    </div>
                    {fa.decision_notes ? (
                      <Alert tone={fa.status === "rejected" ? "danger" : "success"} className="mt-3" title="Decision notes">
                        {fa.decision_notes}
                      </Alert>
                    ) : null}
                  </div>
                  {["submitted", "under_review"].includes(fa.status) && canDecide ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => {
                          setDecidingFunding({ fa, decision: "approved" });
                          setFundingNotes("");
                          setFundingApproved(fa.amount_requested != null ? String(fa.amount_requested) : "");
                        }}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDecidingFunding({ fa, decision: "rejected" });
                          setFundingNotes("");
                          setFundingApproved("");
                        }}
                      >
                        <ThumbsDown className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  ) : null}
                </div>
              </Card>
            ))
          )}
        </div>
      ) : null}

      {/* New incubation application */}
      <Modal open={newAppOpen} onClose={() => setNewAppOpen(false)} title="New incubation application" description="Create a draft. You can refine it before submitting." size="lg">
        {eligibleProjects.length === 0 ? (
          <Alert tone="warn" title="No eligible projects">
            Incubation applications open once a project reaches Stage 8 (final assessment and incubation readiness). Keep
            progressing through your roadmap and come back when you are eligible.
          </Alert>
        ) : (
          <form onSubmit={createApplication} className="space-y-4">
            <Field label="Project" required>
              <Select name="project_id" required defaultValue="">
                <option value="" disabled>
                  Select a project…
                </option>
                {eligibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.project_code} · {p.title} (Stage {p.current_stage})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Motivation" required hint="Minimum 20 characters. Why should AUST incubate this venture?">
              <Textarea name="motivation" rows={4} required minLength={20} maxLength={5000} />
            </Field>
            <Field label="Readiness summary" hint="Optional — describe traction, team, evidence and support needs.">
              <Textarea name="readiness_summary" rows={3} maxLength={5000} />
            </Field>
            <Field label="Cohort (optional)">
              <Input name="cohort" maxLength={80} placeholder="e.g. Cohort 2026A" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setNewAppOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                <Rocket className="h-4 w-4" /> Create draft
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Recommend */}
      <Modal open={Boolean(recommending)} onClose={() => setRecommending(null)} title="Recommend for incubation decision" description="Your recommendation and notes are recorded in the audit trail.">
        <div className="space-y-4">
          {recommending?.readiness_score != null ? (
            <Alert tone={recommending.readiness_score >= 60 ? "success" : "warn"}>
              Readiness score: <span className="font-bold">{Math.round(recommending.readiness_score)}%</span>. The configured
              minimum score required for incubation approval is shown in system settings.
            </Alert>
          ) : null}
          <Field label="Recommendation notes">
            <Textarea rows={4} value={recommendNotes} onChange={(e) => setRecommendNotes(e.target.value)} placeholder="Summarise the evidence supporting this recommendation." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRecommending(null)}>
              Cancel
            </Button>
            <Button loading={busy} onClick={recommendApplication}>
              <ThumbsUp className="h-4 w-4" /> Recommend
            </Button>
          </div>
        </div>
      </Modal>

      {/* Decision */}
      <Modal
        open={Boolean(deciding)}
        onClose={() => setDeciding(null)}
        title={deciding?.decision === "approved" ? "Approve for incubation" : "Reject incubation application"}
        description={deciding ? `${deciding.app.project?.project_code} · ${deciding.app.project?.title ?? ""}` : undefined}
      >
        <div className="space-y-4">
          <Field label="Decision notes" required={deciding?.decision === "rejected"}>
            <Textarea rows={4} value={decisionNotes} onChange={(e) => setDecisionNotes(e.target.value)} />
          </Field>
          {deciding?.decision === "approved" ? (
            <Field label="Cohort">
              <Input value={decisionCohort} onChange={(e) => setDecisionCohort(e.target.value)} placeholder="e.g. Cohort 2026A" />
            </Field>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeciding(null)}>
              Cancel
            </Button>
            <Button
              variant={deciding?.decision === "approved" ? "success" : "danger"}
              loading={busy}
              disabled={deciding?.decision === "rejected" && decisionNotes.trim().length < 3}
              onClick={decideApplication}
            >
              {deciding?.decision === "approved" ? "Approve" : "Reject"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* New funding opportunity */}
      <Modal open={newOppOpen} onClose={() => setNewOppOpen(false)} title="Add funding opportunity" description="Visible to students once active." size="lg">
        <form onSubmit={createOpportunity} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title" required>
              <Input name="title" required minLength={3} maxLength={300} />
            </Field>
            <Field label="Provider" required>
              <Input name="provider" required minLength={2} maxLength={200} />
            </Field>
          </div>
          <Field label="Description">
            <Textarea name="description" rows={3} />
          </Field>
          <Field label="Eligibility">
            <Textarea name="eligibility" rows={2} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Minimum amount">
              <Input name="amount_min" type="number" min="0" step="0.01" />
            </Field>
            <Field label="Maximum amount">
              <Input name="amount_max" type="number" min="0" step="0.01" />
            </Field>
            <Field label="Currency">
              <Input name="currency" defaultValue="NGN" maxLength={8} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Deadline">
              <Input name="deadline" type="date" />
            </Field>
            <Field label="Application URL">
              <Input name="application_url" type="url" placeholder="https://…" />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setNewOppOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Plus className="h-4 w-4" /> Publish opportunity
            </Button>
          </div>
        </form>
      </Modal>

      {/* Apply for funding */}
      <Modal
        open={Boolean(applyOpp)}
        onClose={() => setApplyOpp(null)}
        title={`Apply: ${applyOpp?.title ?? ""}`}
        description={applyOpp ? `${applyOpp.provider} · Deadline ${applyOpp.deadline ? formatDate(applyOpp.deadline) : "rolling"}` : undefined}
      >
        <form onSubmit={applyForFunding} className="space-y-4">
          <Field label="Project" required>
            <Select name="project_id" required defaultValue="">
              <option value="" disabled>
                Select the project…
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} · {p.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Amount requested${applyOpp ? ` (${applyOpp.currency})` : ""}`} hint={applyOpp?.amount_max != null ? `Maximum ${applyOpp.amount_max.toLocaleString()}` : undefined}>
            <Input name="amount_requested" type="number" min="0" step="0.01" max={applyOpp?.amount_max ?? undefined} />
          </Field>
          <Field label="Summary" required hint="Minimum 10 characters. How will the funds be used?">
            <Textarea name="summary" rows={4} required minLength={10} maxLength={5000} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setApplyOpp(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={projects.length === 0}>
              <Send className="h-4 w-4" /> Submit application
            </Button>
          </div>
        </form>
      </Modal>

      {/* Decide funding application */}
      <Modal
        open={Boolean(decidingFunding)}
        onClose={() => setDecidingFunding(null)}
        title={decidingFunding?.decision === "approved" ? "Approve funding application" : "Reject funding application"}
        description={decidingFunding ? `${decidingFunding.fa.opportunity?.title ?? "Opportunity"} · ${decidingFunding.fa.project?.title ?? "Project"}` : undefined}
      >
        <div className="space-y-4">
          {decidingFunding?.decision === "approved" ? (
            <Field label={`Amount approved (${decidingFunding.fa.opportunity?.currency ?? "NGN"})`}>
              <Input type="number" min="0" step="0.01" value={fundingApproved} onChange={(e) => setFundingApproved(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Decision notes" required={decidingFunding?.decision === "rejected"}>
            <Textarea rows={4} value={fundingNotes} onChange={(e) => setFundingNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDecidingFunding(null)}>
              Cancel
            </Button>
            <Button
              variant={decidingFunding?.decision === "approved" ? "success" : "danger"}
              loading={busy}
              disabled={decidingFunding?.decision === "rejected" && fundingNotes.trim().length < 3}
              onClick={decideFunding}
            >
              {decidingFunding?.decision === "approved" ? "Approve funding" : "Reject application"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
