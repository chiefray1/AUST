"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CheckCircle2, ClipboardList, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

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
  Select,
  Skeleton,
  Tabs,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { hasPerm, useAuthStore } from "@/lib/auth-store";
import { formatDateTime } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { useAction } from "@/lib/use-action";
import type { GradeScaleBand, Rubric } from "@/lib/types";

type Tab = "rubrics" | "scale";

interface CriterionDraft {
  key: string;
  name: string;
  description: string;
  weight: string;
  max_score: string;
  stage_numbers: number[];
}

interface BandDraft {
  letter: string;
  name: string;
  min_percentage: string;
  max_percentage: string;
  grade_point: string;
}

function emptyCriterion(): CriterionDraft {
  return { key: "", name: "", description: "", weight: "25", max_score: "100", stage_numbers: [] };
}

function stageLabel(numbers: number[]) {
  if (numbers.length === 0) return "All stages";
  return numbers.map((n) => `S${n}`).join(", ");
}

function RubricModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => Promise<void> | void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [criteria, setCriteria] = useState<CriterionDraft[]>([emptyCriterion()]);
  const [totalPoints, setTotalPoints] = useState("100");

  useEffect(() => {
    if (open) {
      setCriteria([emptyCriterion()]);
      setTotalPoints("100");
    }
  }, [open]);

  function update(index: number, patch: Partial<CriterionDraft>) {
    setCriteria((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  function toggleStage(index: number, stage: number) {
    setCriteria((prev) =>
      prev.map((c, i) => {
        if (i !== index) return c;
        const has = c.stage_numbers.includes(stage);
        return { ...c, stage_numbers: has ? c.stage_numbers.filter((n) => n !== stage) : [...c.stage_numbers, stage].sort((a, b) => a - b) };
      }),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    if (criteria.length === 0) {
      toast.error("Add at least one criterion.");
      return;
    }
    const keys = criteria.map((c) => c.key.trim());
    for (const c of criteria) {
      if (!/^[a-z0-9_]{2,60}$/.test(c.key.trim())) {
        toast.error("Criterion keys must be 2–60 characters using lowercase letters, digits and underscores.");
        return;
      }
      if (c.name.trim().length < 2) {
        toast.error("Every criterion needs a name of at least 2 characters.");
        return;
      }
      const w = Number(c.weight);
      if (!Number.isFinite(w) || w <= 0 || w > 100) {
        toast.error("Criterion weights must be greater than 0 and at most 100.");
        return;
      }
      const max = Number(c.max_score);
      if (!Number.isFinite(max) || max <= 0 || max > 1000) {
        toast.error("Criterion max score must be between 0 and 1000.");
        return;
      }
    }
    if (new Set(keys).size !== keys.length) {
      toast.error("Criterion keys must be unique.");
      return;
    }
    const payload = {
      name: String(fd.get("name") || "").trim(),
      description: String(fd.get("description") || "").trim() || null,
      total_points: Number(totalPoints) || 100,
      criteria: criteria.map((c, idx) => ({
        key: c.key.trim(),
        name: c.name.trim(),
        description: c.description.trim() || null,
        weight: Number(c.weight),
        max_score: Number(c.max_score),
        stage_numbers: c.stage_numbers,
        order_index: idx,
      })),
    };
    const ok = await run(async () => {
      await api.post("/rubrics", payload);
      await onCreated();
    }, "Rubric created as a new draft version. Activate it when it is ready for use.");
    if (ok) onClose();
  }

  const weightSum = criteria.reduce((acc, c) => acc + (Number(c.weight) || 0), 0);

  return (
    <Modal open={open} onClose={onClose} title="New assessment rubric" description="Define weighted criteria used by supervisors and the panel to score student work." size="xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Rubric name" required>
              <Input name="name" required minLength={3} maxLength={200} placeholder="e.g. Innovation Project Assessment 2026" />
            </Field>
          </div>
          <Field label="Total points">
            <Input type="number" min={1} step="1" value={totalPoints} onChange={(e) => setTotalPoints(e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <Input name="description" placeholder="When and how this rubric is applied" />
        </Field>

        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">Criteria</div>
            <div className="text-[11px] text-slate-400">
              Total weight: <span className={weightSum === 100 ? "font-bold text-emerald-600" : "font-bold text-amber-600"}>{weightSum}</span>
              {weightSum !== 100 ? " — weights are normalised by the grading engine, but 100 keeps percentages intuitive." : ""}
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setCriteria((prev) => [...prev, emptyCriterion()])}>
            <Plus className="h-3.5 w-3.5" /> Add criterion
          </Button>
        </div>

        <div className="space-y-3">
          {criteria.map((c, i) => (
            <div key={i} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-400">Criterion {i + 1}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={criteria.length <= 1}
                  onClick={() => setCriteria((prev) => prev.filter((_, idx) => idx !== i))}
                  aria-label="Remove criterion"
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                </Button>
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Key" required hint="lowercase, digits, _">
                  <Input value={c.key} onChange={(e) => update(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} required placeholder="problem_fit" />
                </Field>
                <Field label="Name" required>
                  <Input value={c.name} onChange={(e) => update(i, { name: e.target.value })} required placeholder="Problem–solution fit" />
                </Field>
                <Field label="Weight" required>
                  <Input type="number" min="0.01" max="100" step="0.5" value={c.weight} onChange={(e) => update(i, { weight: e.target.value })} required />
                </Field>
                <Field label="Max score" required>
                  <Input type="number" min="1" max="1000" step="1" value={c.max_score} onChange={(e) => update(i, { max_score: e.target.value })} required />
                </Field>
              </div>
              <div className="mt-3">
                <Input value={c.description} onChange={(e) => update(i, { description: e.target.value })} placeholder="What reviewers should look for (optional)" />
              </div>
              <div className="mt-3">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Applies to stages (none = all stages)</div>
                <div className="flex flex-wrap gap-1">
                  {Array.from({ length: 10 }, (_, s) => s + 1).map((stage) => {
                    const active = c.stage_numbers.includes(stage);
                    return (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => toggleStage(i, stage)}
                        className={`rounded-md px-2 py-1 text-[11px] font-bold transition ${
                          active ? "bg-navy-900 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                        }`}
                      >
                        S{stage}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            <ClipboardList className="h-4 w-4" /> Create rubric
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RubricsTab() {
  const queryClient = useQueryClient();
  const { busy, run } = useAction();
  const [createOpen, setCreateOpen] = useState(false);
  const query = useQuery({
    queryKey: ["rubrics"],
    queryFn: () => api.get<Rubric[]>("/rubrics"),
    retry: 0,
  });
  const rubrics = query.data ?? [];

  async function activate(rubric: Rubric) {
    await run(async () => {
      await api.post(`/rubrics/${rubric.id}/activate`);
      await queryClient.invalidateQueries({ queryKey: ["rubrics"] });
    }, `Rubric "${rubric.name}" is now the active rubric for new assessments.`);
  }

  if (query.isLoading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Rubrics are versioned. Creating a new rubric does not alter historical assessments; activating one makes it available for new
          evaluations.
        </p>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New rubric
        </Button>
      </div>
      {rubrics.length === 0 ? (
        <EmptyState icon={<ClipboardList className="h-7 w-7" />} title="No rubrics yet" description="Create the first rubric so supervisors and panels can score assessments consistently." />
      ) : (
        <div className="space-y-4">
          {rubrics.map((r) => (
            <Card key={r.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{r.name}</h3>
                    <Badge tone={r.is_active ? "success" : "neutral"}>{r.is_active ? "Active" : "Inactive"}</Badge>
                    <Badge tone="info">Version {r.version}</Badge>
                  </div>
                  {r.description ? <p className="mt-1 text-xs text-slate-600">{r.description}</p> : null}
                  <div className="mt-1 text-[11px] text-slate-400">
                    Total points {r.total_points} · Created {r.created_at ? formatDateTime(r.created_at) : "—"}
                    {r.academic_session_id ? " · Session-scoped" : ""}
                  </div>
                </div>
                {!r.is_active ? (
                  <Button size="sm" variant="outline" loading={busy} onClick={() => activate(r)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Activate
                  </Button>
                ) : null}
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-400">
                      <th className="py-2 pr-4">Criterion</th>
                      <th className="py-2 pr-4">Key</th>
                      <th className="py-2 pr-4">Weight</th>
                      <th className="py-2 pr-4">Max score</th>
                      <th className="py-2">Stages</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.criteria.map((c) => (
                      <tr key={c.id ?? c.key} className="border-b border-slate-100 text-slate-700">
                        <td className="py-2 pr-4">
                          <div className="font-semibold text-slate-800">{c.name}</div>
                          {c.description ? <div className="text-[11px] text-slate-400">{c.description}</div> : null}
                        </td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-navy-700">{c.key}</td>
                        <td className="py-2 pr-4 font-semibold">{c.weight}</td>
                        <td className="py-2 pr-4">{c.max_score}</td>
                        <td className="py-2 text-slate-500">{stageLabel(c.stage_numbers)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}
      <RubricModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={async () => {
          await queryClient.invalidateQueries({ queryKey: ["rubrics"] });
        }}
      />
    </div>
  );
}

function ScaleTab() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { busy, run } = useAction();
  const query = useQuery({
    queryKey: ["grade-scale"],
    queryFn: () => api.get<{ bands: GradeScaleBand[] }>("/grade-scale"),
    retry: 0,
  });
  const [bands, setBands] = useState<BandDraft[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (query.data && !loaded) {
      setBands(
        query.data.bands.map((b) => ({
          letter: b.letter,
          name: b.name ?? "",
          min_percentage: String(b.min_percentage),
          max_percentage: String(b.max_percentage),
          grade_point: String(b.grade_point),
        })),
      );
      setLoaded(true);
    }
  }, [query.data, loaded]);

  function update(index: number, patch: Partial<BandDraft>) {
    setBands((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  }

  function addBand() {
    setBands((prev) => [...prev, { letter: "", name: "", min_percentage: "0", max_percentage: "39.99", grade_point: "0" }]);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (bands.length === 0) {
      toast.error("At least one grading band is required.");
      return;
    }
    for (const b of bands) {
      if (!b.letter.trim()) {
        toast.error("Every band needs a letter grade.");
        return;
      }
      const min = Number(b.min_percentage);
      const max = Number(b.max_percentage);
      const gp = Number(b.grade_point);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max > 100 || max <= min) {
        toast.error(`Band ${b.letter}: min must be ≥ 0 and max must be greater than min (≤ 100).`);
        return;
      }
      if (!Number.isFinite(gp) || gp < 0 || gp > 5) {
        toast.error(`Band ${b.letter}: grade point must be between 0 and 5.`);
        return;
      }
    }
    const payload = {
      bands: bands.map((b) => ({
        letter: b.letter.trim().toUpperCase(),
        name: b.name.trim() || null,
        min_percentage: Number(b.min_percentage),
        max_percentage: Number(b.max_percentage),
        grade_point: Number(b.grade_point),
        is_active: true,
      })),
    };
    const ok = await run(async () => {
      await api.put("/grade-scale", payload);
      await queryClient.invalidateQueries({ queryKey: ["grade-scale"] });
    }, "Grading scale saved. Newly computed grades will use the updated bands.");
    if (ok) {
      setLoaded(false);
      await query.refetch();
    }
  }

  if (query.isLoading) return <Skeleton className="h-72" />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <form onSubmit={save} className="space-y-4">
      <Alert tone="info" title="Institution-wide letter grade bands">
        Bands must not overlap. The grading engine converts published percentage scores into letter grades and grade points using this
        scale. Changes are audited and never rewrite already-published grades.
      </Alert>
      <Card className="divide-y divide-slate-100 p-0">
        <div className="hidden grid-cols-12 gap-2 bg-slate-50 px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-500 sm:grid">
          <div className="col-span-2">Letter</div>
          <div className="col-span-3">Description</div>
          <div className="col-span-2">Min %</div>
          <div className="col-span-2">Max %</div>
          <div className="col-span-2">Grade point</div>
          <div className="col-span-1" />
        </div>
        {bands.map((b, i) => (
          <div key={i} className="grid grid-cols-2 gap-2 px-4 py-3 sm:grid-cols-12 sm:items-center">
            <div className="sm:col-span-2">
              <Input value={b.letter} onChange={(e) => update(i, { letter: e.target.value.toUpperCase() })} maxLength={8} placeholder="A" required aria-label={`Band ${i + 1} letter`} className="font-bold uppercase" />
            </div>
            <div className="sm:col-span-3">
              <Input value={b.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="Excellent" aria-label={`Band ${i + 1} description`} />
            </div>
            <div className="sm:col-span-2">
              <Input type="number" step="0.01" min="0" max="100" value={b.min_percentage} onChange={(e) => update(i, { min_percentage: e.target.value })} required aria-label={`Band ${i + 1} minimum`} />
            </div>
            <div className="sm:col-span-2">
              <Input type="number" step="0.01" min="0" max="100" value={b.max_percentage} onChange={(e) => update(i, { max_percentage: e.target.value })} required aria-label={`Band ${i + 1} maximum`} />
            </div>
            <div className="sm:col-span-2">
              <Input type="number" step="0.01" min="0" max="5" value={b.grade_point} onChange={(e) => update(i, { grade_point: e.target.value })} required aria-label={`Band ${i + 1} grade point`} />
            </div>
            <div className="flex justify-end sm:col-span-1">
              <Button type="button" size="sm" variant="ghost" disabled={bands.length <= 1} onClick={() => setBands((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Remove band">
                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              </Button>
            </div>
          </div>
        ))}
      </Card>
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="outline" onClick={addBand}>
          <Plus className="h-4 w-4" /> Add band
        </Button>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setLoaded(false);
              query.refetch();
            }}
          >
            Reset
          </Button>
          <Button type="submit" loading={busy}>
            <Save className="h-4 w-4" /> Save grading scale
          </Button>
        </div>
      </div>
    </form>
  );
}

export default function AdminCurriculumPage() {
  const user = useAuthStore((s) => s.user);
  const canManage = hasPerm(user, "assessments:manage_rubrics");
  const [requestedTab, setRequestedTab] = useQueryParam("tab", "");
  const tab: Tab = requestedTab === "scale" ? "scale" : "rubrics";
  const setTab = (next: Tab) => setRequestedTab(next === "rubrics" ? "" : next);

  if (!canManage) {
    return (
      <EmptyState
        icon={<ShieldCheck className="h-7 w-7" />}
        title="Curriculum configuration access required"
        description="Your account does not have permission to manage rubrics or the grading scale."
      />
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Administration"
        title="Assessment framework"
        description="Manage versioned assessment rubrics and the institution-wide grading scale. Only authorised assessors publish official grades — AI never does."
      />
      <Tabs
        items={[
          { value: "rubrics", label: "Rubrics" },
          { value: "scale", label: "Grading scale" },
        ]}
        value={tab}
        onChange={(v) => setTab(v as Tab)}
        className="mb-5"
      />
      {tab === "rubrics" ? <RubricsTab /> : null}
      {tab === "scale" ? <ScaleTab /> : null}
      <div className="mt-6 flex items-center gap-1.5 text-[11px] text-slate-400">
        <Award className="h-3.5 w-3.5" /> Official grades are computed by the backend grading engine from approved assessor scores and
        published only by authorised staff.
      </div>
    </div>
  );
}
