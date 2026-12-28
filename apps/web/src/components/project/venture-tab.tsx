"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, Building2, ExternalLink, Plus, Rocket, ShieldCheck, Users } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import type { ProjectTabProps } from "@/components/project/types";
import { ApiError, api, errorMessage } from "@/lib/api";
import { hasAnyPerm, hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, statusLabel, statusTone } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { DocumentItem, InvestorInterest, StartupProfile } from "@/lib/types";

const STAGES = [
  { value: "idea", label: "Idea" },
  { value: "validation", label: "Validation" },
  { value: "mvp", label: "MVP" },
  { value: "launched", label: "Launched" },
  { value: "growth", label: "Growth" },
];

const REGISTRATION = [
  { value: "not_registered", label: "Not registered" },
  { value: "in_progress", label: "Registration in progress" },
  { value: "registered", label: "Registered" },
];

const INTEREST_TYPES = ["investment", "partnership", "pilot", "mentorship", "other"];
const INTEREST_STATUSES = ["new", "screening", "meeting", "closed"];

export function VentureTab({ project }: ProjectTabProps) {
  const user = useAuthStore((s) => s.user);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [startupName, setStartupName] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [sector, setSector] = useState("");
  const [stage, setStage] = useState("idea");
  const [registrationStatus, setRegistrationStatus] = useState("not_registered");
  const [evidenceDocId, setEvidenceDocId] = useState("");
  const [website, setWebsite] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [tractionText, setTractionText] = useState("{}");
  const [fundingRaised, setFundingRaised] = useState("0");
  const [teamSize, setTeamSize] = useState("1");
  const [isPublic, setIsPublic] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [interestOpen, setInterestOpen] = useState(false);

  const isOwnerOrLeader = project.members.some(
    (m) => m.is_active && m.user_id === user?.id && (m.role === "owner" || m.role === "leader"),
  );
  const isIncubationStaff = hasAnyPerm(user, ["incubation:manage", "incubation:decide", "projects:manage_assignments"]);
  const canManageStartup = isOwnerOrLeader || isIncubationStaff || user?.role === "super_admin";
  const canVerifyStartup = hasPerm(user, "startups:verify");
  const canViewInterests = canManageStartup || hasPerm(user, "incubation:review");

  const startupQuery = useQuery({
    queryKey: ["project-startup", project.id],
    queryFn: async () => {
      try {
        return await api.get<StartupProfile>(`/projects/${project.id}/startup`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    retry: 0,
  });
  const startup = startupQuery.data ?? null;

  const docsQuery = useQuery({
    queryKey: ["project-documents", project.id],
    queryFn: () => api.get<DocumentItem[]>(`/documents?project_id=${project.id}`),
    retry: 0,
  });
  const docs = docsQuery.data ?? [];

  const interestsQuery = useQuery({
    queryKey: ["project-investor-interests", project.id],
    queryFn: () => api.get<InvestorInterest[]>(`/projects/${project.id}/investor-interests`),
    enabled: canViewInterests,
    retry: 0,
  });
  const interests = interestsQuery.data ?? [];

  useEffect(() => {
    if (hydrated) return;
    if (startupQuery.isLoading) return;
    if (startup) {
      setStartupName(startup.startup_name);
      setTagline(startup.tagline ?? "");
      setDescription(startup.description ?? "");
      setSector(startup.sector ?? "");
      setStage(startup.stage);
      setRegistrationStatus(startup.registration_status);
      setEvidenceDocId(startup.registration_evidence_document_id ?? "");
      setWebsite(startup.website ?? "");
      setContactEmail(startup.contact_email ?? "");
      setTractionText(JSON.stringify(startup.traction ?? {}, null, 2));
      setFundingRaised(String(startup.funding_raised ?? 0));
      setTeamSize(String(startup.team_size ?? 1));
      setIsPublic(Boolean(startup.is_public));
    } else {
      setContactEmail(user?.email ?? "");
    }
    setHydrated(true);
  }, [startup, startupQuery.isLoading, hydrated, user?.email]);

  const tractionSummary = useMemo(() => {
    const t = startup?.traction ?? {};
    return Object.entries(t).filter(([, v]) => v !== null && v !== undefined && v !== "");
  }, [startup]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["project-startup", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project-investor-interests", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["project", project.id] });
    await queryClient.invalidateQueries({ queryKey: ["projects", "list"] });
  }

  async function saveStartup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let traction: Record<string, unknown> = {};
    if (tractionText.trim()) {
      try {
        const parsed = JSON.parse(tractionText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          toast.error("Traction must be a JSON object, e.g. {\"users\": 120, \"pilots\": 2}.");
          return;
        }
        traction = parsed as Record<string, unknown>;
      } catch {
        toast.error("Traction must be valid JSON, e.g. {\"users\": 120, \"pilots\": 2}.");
        return;
      }
    }
    const payload = {
      startup_name: startupName.trim(),
      tagline: tagline.trim() || null,
      description: description.trim() || null,
      sector: sector.trim() || null,
      stage,
      registration_status: registrationStatus,
      registration_evidence_document_id: evidenceDocId || null,
      website: website.trim() || null,
      contact_email: contactEmail.trim() || null,
      traction,
      funding_raised: Number(fundingRaised || 0),
      team_size: Number(teamSize || 1),
      is_public: isPublic,
    };
    await run(async () => {
      await api.put<StartupProfile>(`/projects/${project.id}/startup`, payload);
      await refresh();
    }, "Startup profile saved.");
  }

  async function verifyStartup(verified: boolean) {
    const notes = verified
      ? window.prompt("Verification notes (optional):") ?? undefined
      : window.prompt("Reason for removing verification (optional):") ?? undefined;
    await run(async () => {
      await api.post(`/projects/${project.id}/startup/verify`, { verified, notes: notes?.trim() || null });
      await refresh();
    }, verified ? "Startup registration verified." : "Startup verification removed.");
  }

  async function createInterest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload = {
      organization_name: String(fd.get("organization_name") || "").trim(),
      contact_name: String(fd.get("contact_name") || "").trim() || null,
      contact_email: String(fd.get("contact_email") || "").trim(),
      interest_type: String(fd.get("interest_type") || "investment"),
      message: String(fd.get("message") || "").trim() || null,
    };
    const ok = await run(async () => {
      await api.post(`/projects/${project.id}/investor-interests`, payload);
      form.reset();
      setInterestOpen(false);
      await refresh();
    }, "Investor interest recorded.");
    if (!ok) return;
  }

  async function updateInterest(id: string, status: string) {
    await run(async () => {
      await api.patch(`/investor-interests/${id}`, { status });
      await refresh();
    }, "Interest status updated.");
  }

  if (startupQuery.isLoading) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-96" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (startupQuery.isError) {
    return <Alert tone="danger">{errorMessage(startupQuery.error)}</Alert>;
  }

  return (
    <div className="space-y-5">
      <Alert tone="info" title="Startup &amp; venture profile">
        Use this space when your project is moving toward venture creation or incubation. A startup becomes publicly listed in the
        showcase only when you opt in to the public showcase and only after university verification of its claim. Never claim
        registration or funding that has not been verified.
      </Alert>

      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Rocket className="h-4 w-4 text-emerald-600" /> Startup profile
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {startup
                  ? `Last updated ${formatDateTime(startup.updated_at ?? startup.created_at)}`
                  : "Set up a venture profile for this project."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {startup ? (
                <>
                  <Badge tone="info">{statusLabel(startup.stage)}</Badge>
                  <Badge tone={startup.registration_verified ? "success" : startup.registration_status === "registered" ? "warn" : "neutral"}>
                    {startup.registration_verified
                      ? "Registration verified"
                      : startup.registration_status === "registered"
                        ? "Registered — awaiting verification"
                        : statusLabel(startup.registration_status)}
                  </Badge>
                  {startup.is_public ? <Badge tone="purple">Public showcase</Badge> : null}
                </>
              ) : null}
            </div>
          </div>

          {canManageStartup ? (
            <form onSubmit={saveStartup} className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Startup name" required>
                  <Input value={startupName} onChange={(e) => setStartupName(e.target.value)} required minLength={2} maxLength={240} />
                </Field>
                <Field label="Sector">
                  <Input value={sector} onChange={(e) => setSector(e.target.value)} maxLength={120} placeholder="e.g. AgriTech, FinTech, Health" />
                </Field>
              </div>
              <Field label="Tagline">
                <Input value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={300} placeholder="One-line pitch" />
              </Field>
              <Field label="Description">
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="What does the startup do, for whom, and why now?" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Venture stage">
                  <Select value={stage} onChange={(e) => setStage(e.target.value)}>
                    {STAGES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Registration status">
                  <Select value={registrationStatus} onChange={(e) => setRegistrationStatus(e.target.value)}>
                    {REGISTRATION.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field
                label="Registration evidence"
                hint="Attach a supporting document uploaded to this project (e.g. incorporation certificate). Verification requires a document and 'Registered' status."
              >
                <Select value={evidenceDocId} onChange={(e) => setEvidenceDocId(e.target.value)}>
                  <option value="">No evidence document selected</option>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({statusLabel(d.category)})
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Website">
                  <Input type="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" />
                </Field>
                <Field label="Contact email">
                  <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
                </Field>
                <Field label="Funding raised (₦)">
                  <Input type="number" min="0" step="0.01" value={fundingRaised} onChange={(e) => setFundingRaised(e.target.value)} />
                </Field>
                <Field label="Team size">
                  <Input type="number" min="1" value={teamSize} onChange={(e) => setTeamSize(e.target.value)} />
                </Field>
              </div>
              <Field label="Traction (JSON object)" hint='e.g. {"users": 120, "pilots": 2, "revenue_monthly": 500000}'>
                <Textarea value={tractionText} onChange={(e) => setTractionText(e.target.value)} rows={3} className="font-mono text-xs" />
              </Field>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>
                  List this startup on the public AUST innovation showcase.
                  <span className="block text-xs text-slate-500">Only publish non-confidential information. Confidential ideas are never shown publicly.</span>
                </span>
              </label>
              <Button type="submit" loading={busy}>
                <Briefcase className="h-4 w-4" /> Save startup profile
              </Button>
            </form>
          ) : startup ? (
            <div className="mt-5 space-y-4 text-sm">
              <div>
                <div className="text-xl font-extrabold text-slate-900">{startup.startup_name}</div>
                {startup.tagline ? <div className="text-slate-600">{startup.tagline}</div> : null}
              </div>
              {startup.description ? <p className="whitespace-pre-line leading-relaxed text-slate-700">{startup.description}</p> : null}
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Sector</dt>
                  <dd className="text-slate-700">{startup.sector ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Team size</dt>
                  <dd className="text-slate-700">{startup.team_size}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Funding raised</dt>
                  <dd className="text-slate-700">{startup.funding_raised.toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Contact</dt>
                  <dd className="text-slate-700">{startup.contact_email ?? "—"}</dd>
                </div>
              </dl>
              {startup.website ? (
                <a href={startup.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:underline">
                  {startup.website} <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
              {tractionSummary.length > 0 ? (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Traction</div>
                  <div className="mt-1 grid gap-2 sm:grid-cols-3">
                    {tractionSummary.map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                        <div className="text-slate-500">{statusLabel(k)}</div>
                        <div className="font-semibold text-slate-800">{typeof v === "object" ? JSON.stringify(v) : String(v)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              <Alert tone="info">Only the project owner/leader or authorised incubation staff can edit the startup profile.</Alert>
            </div>
          ) : (
            <EmptyState
              title="No startup profile yet"
              description="Once the project has a validated solution, the project owner or leader can create a startup profile to track venture milestones and apply for incubation."
              className="mt-5 py-10"
            />
          )}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Registration verification
            </h3>
            {startup ? (
              <>
                {startup.registration_verified ? (
                  <Alert tone="success" className="mt-3" title="Verified by the university">
                    Verified {startup.verified_at ? formatDateTime(startup.verified_at) : ""}. The public showcase will display this startup’s
                    registration as verified.
                  </Alert>
                ) : (
                  <Alert tone={startup.registration_status === "registered" ? "info" : "warn"} className="mt-3">
                    {startup.registration_status === "registered"
                      ? "Registration has been declared, but the university has not yet verified the evidence document."
                      : startup.registration_status === "in_progress"
                        ? "Registration is in progress. Upload evidence and update the status once complete."
                        : "This startup has not declared registration. The system never claims verified registration for unregistered startups."}
                  </Alert>
                )}
                {canVerifyStartup ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {startup.registration_verified ? (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => verifyStartup(false)}>
                        Remove verification
                      </Button>
                    ) : (
                      <Button size="sm" variant="success" loading={busy} onClick={() => verifyStartup(true)}>
                        <ShieldCheck className="h-3.5 w-3.5" /> Verify registration
                      </Button>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="mt-2 text-sm text-slate-500">Create a startup profile first. Verification is performed by an authorised university verifier.</p>
            )}
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Building2 className="h-4 w-4 text-emerald-600" /> Investor &amp; partner interest
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">Private to the project owner/leader and authorised incubation staff.</p>
              </div>
              {canViewInterests ? (
                <Button size="sm" variant="outline" onClick={() => setInterestOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Log interest
                </Button>
              ) : null}
            </div>

            {!canViewInterests ? (
              <p className="mt-3 text-sm text-slate-500">Only the project owner/leader and authorised incubation staff can view investor interest.</p>
            ) : interestsQuery.isLoading ? (
              <div className="mt-3 space-y-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-20" />
                ))}
              </div>
            ) : interestsQuery.isError ? (
              <Alert tone="danger" className="mt-3">
                {errorMessage(interestsQuery.error)}
              </Alert>
            ) : interests.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No investor or partner interest has been recorded yet.</p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {interests.map((i) => (
                  <div key={i.id} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{i.organization_name}</div>
                        <div className="text-xs text-slate-500">
                          {i.contact_name ? `${i.contact_name} · ` : ""}
                          {i.contact_email}
                        </div>
                      </div>
                      <Badge tone={statusTone(i.interest_type)}>{statusLabel(i.interest_type)}</Badge>
                    </div>
                    {i.message ? <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-700">{i.message}</p> : null}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">{formatDateTime(i.created_at)}</span>
                      {canViewInterests ? (
                        <Select value={i.status} onChange={(e) => updateInterest(i.id, e.target.value)} className="h-7 w-32 text-xs" aria-label="Interest status">
                          {INTEREST_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {statusLabel(s)}
                            </option>
                          ))}
                        </Select>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal open={interestOpen} onClose={() => setInterestOpen(false)} title="Log investor or partner interest" description="Record interest received outside the platform so the incubation office can follow up.">
        <form onSubmit={createInterest} className="space-y-4">
          <Field label="Organisation" required>
            <Input name="organization_name" required minLength={2} maxLength={240} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Contact name">
              <Input name="contact_name" maxLength={200} />
            </Field>
            <Field label="Contact email" required>
              <Input name="contact_email" type="email" required />
            </Field>
          </div>
          <Field label="Interest type">
            <Select name="interest_type" defaultValue="investment">
              {INTEREST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {statusLabel(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Message / notes">
            <Textarea name="message" rows={3} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setInterestOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Users className="h-4 w-4" /> Save interest
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
