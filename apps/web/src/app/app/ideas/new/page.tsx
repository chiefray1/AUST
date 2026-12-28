"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Lightbulb, Save, Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Alert, Button, Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import { fieldBool, fieldText, useAction } from "@/lib/use-action";
import type { Category, Idea } from "@/lib/types";

export default function NewIdeaPage() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const { busy, run } = useAction();
  const [serverError, setServerError] = useState<string | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/university/categories"),
  });
  const categories = categoriesQuery.data ?? [];
  const isStudent = Boolean(user?.student_profile);

  async function handleSubmit(event: FormEvent<HTMLFormElement>, publishNow: boolean) {
    event.preventDefault();
    setServerError(null);
    const form = event.currentTarget;
    const fd = new FormData(form);
    const payload = {
      title: fieldText(fd, "title"),
      category_id: fieldText(fd, "category_id"),
      problem_statement: fieldText(fd, "problem_statement") || null,
      proposed_solution: fieldText(fd, "proposed_solution") || null,
      target_audience: fieldText(fd, "target_audience") || null,
      expected_impact: fieldText(fd, "expected_impact") || null,
      existing_alternatives: fieldText(fd, "existing_alternatives") || null,
      differentiation: fieldText(fd, "differentiation") || null,
      required_resources: fieldText(fd, "required_resources") || null,
      technical_requirements: fieldText(fd, "technical_requirements") || null,
      expected_timeline: fieldText(fd, "expected_timeline") || null,
      is_team: fieldBool(fd, "is_team"),
      visibility: fieldText(fd, "visibility") || "private",
      confidentiality_level: fieldText(fd, "confidentiality_level") || "standard",
      ip_declaration: fieldBool(fd, "ip_declaration"),
    };
    let created: Idea | null = null;
    const ok = await run(async () => {
      created = await api.post<Idea>("/ideas", payload);
      if (publishNow && created) {
        try {
          await api.post(`/ideas/${created.id}/submit`);
          toast.success("Idea submitted for review. A project workspace will be created when it is approved.");
        } catch (err) {
          toast.error(`Draft saved, but submission failed: ${errorMessage(err)}`);
        }
      } else {
        toast.success("Draft saved.");
      }
      await queryClient.invalidateQueries({ queryKey: ["ideas"] });
    });
    if (ok && created) {
      router.push(`/app/ideas/${(created as Idea).id}`);
    } else if (!ok) {
      setServerError("Could not save the idea. Check the highlighted requirements and try again.");
    }
  }

  if (!isStudent) {
    return (
      <div>
        <PageHeader title="New idea" />
        <Alert tone="warn" title="Student account required">
          Only students can register innovation ideas. <Link href="/app/ideas" className="font-semibold underline">Back to ideas</Link>
        </Alert>
      </div>
    );
  }

  return (
    <div>
      <Link href="/app/ideas" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Back to ideas
      </Link>
      <PageHeader
        eyebrow="New idea"
        title="Register an innovation idea"
        description="Describe the problem, your proposed solution and why it is different. You can save a draft at any time. Submission requires at least 20 characters in the core fields."
      />

      {serverError ? <Alert tone="danger" className="mb-5">{serverError}</Alert> : null}

      <form onSubmit={(e) => handleSubmit(e, false)} className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Lightbulb className="h-4 w-4 text-emerald-600" /> The core idea
            </h2>
            <div className="grid gap-4">
              <Field label="Idea title" required>
                <Input name="title" required minLength={4} maxLength={300} placeholder="e.g. Solar-powered cold storage for rural clinics" />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Category" required>
                  <Select name="category_id" required defaultValue="">
                    <option value="" disabled>
                      {categoriesQuery.isLoading ? "Loading categories…" : "Select a category"}
                    </option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Expected timeline">
                  <Input name="expected_timeline" maxLength={200} placeholder="e.g. 9 months" />
                </Field>
              </div>
              <Field label="Problem statement" hint="What real problem are you solving, for whom, and why does it matter now? (min 20 characters to submit)">
                <Textarea name="problem_statement" rows={4} placeholder="Describe the problem with evidence…" />
              </Field>
              <Field label="Proposed solution" hint="How will your innovation solve the problem? (min 20 characters to submit)">
                <Textarea name="proposed_solution" rows={4} placeholder="Describe your product, service or process…" />
              </Field>
              <Field label="Target audience" hint="Who experiences the problem and who will use the solution? (min 20 characters to submit)">
                <Textarea name="target_audience" rows={2} placeholder="Primary users, beneficiaries and customers…" />
              </Field>
              <Field label="Expected impact" hint="What measurable difference will this make? (min 20 characters to submit)">
                <Textarea name="expected_impact" rows={3} placeholder="Social, economic, environmental or academic impact…" />
              </Field>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 text-sm font-bold text-slate-900">Research &amp; feasibility</h2>
            <div className="grid gap-4">
              <Field label="Existing alternatives">
                <Textarea name="existing_alternatives" rows={2} placeholder="What do people do today instead? Who else is solving this?" />
              </Field>
              <Field label="Differentiation" hint="What makes your approach meaningfully different? (min 20 characters to submit)">
                <Textarea name="differentiation" rows={2} placeholder="Your unique advantage or insight…" />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Required resources">
                  <Textarea name="required_resources" rows={3} placeholder="Equipment, funding, lab access, partnerships…" />
                </Field>
                <Field label="Technical requirements">
                  <Textarea name="technical_requirements" rows={3} placeholder="Skills, technologies, infrastructure…" />
                </Field>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="mb-4 text-sm font-bold text-slate-900">Visibility &amp; confidentiality</h2>
            <div className="grid gap-4">
              <Field label="Who can see this idea?" hint="Confidential ideas are never made public.">
                <Select name="visibility" defaultValue="private">
                  <option value="private">Private — only me</option>
                  <option value="team">Team — team members</option>
                  <option value="supervisors">Supervisors — assigned staff</option>
                  <option value="university">University — AUST staff reviewers</option>
                  <option value="public">Public — general showcase (non-confidential only)</option>
                </Select>
              </Field>
              <Field label="Confidentiality level">
                <Select name="confidentiality_level" defaultValue="standard">
                  <option value="standard">Standard</option>
                  <option value="confidential">Confidential</option>
                  <option value="highly_confidential">Highly confidential</option>
                </Select>
              </Field>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="is_team" className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>This is a team idea (I plan to invite collaborators)</span>
              </label>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="ip_declaration" defaultChecked className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>
                  <strong>Originality &amp; IP declaration.</strong> I confirm this idea is my own original work (or my team&apos;s)
                  and I have disclosed relevant third-party IP. I understand AUST ownership terms will be agreed before
                  incubation.
                </span>
              </label>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex flex-col gap-2">
              <Button type="submit" size="lg" loading={busy} disabled={categories.length === 0}>
                <Save className="h-4 w-4" /> Save draft
              </Button>
              <Button
                type="button"
                variant="success"
                size="lg"
                loading={busy}
                disabled={categories.length === 0}
                onClick={(e) => {
                  const form = (e.currentTarget.closest("form") as HTMLFormElement | null);
                  if (!form) return;
                  if (!form.reportValidity()) return;
                  handleSubmit({ preventDefault() {}, currentTarget: form } as unknown as FormEvent<HTMLFormElement>, true);
                }}
              >
                <Send className="h-4 w-4" /> Save &amp; submit for review
              </Button>
              <p className="text-xs leading-relaxed text-slate-500">
                Submitting locks editing until a reviewer responds. If changes are requested, you can edit and resubmit.
              </p>
            </div>
          </Card>
        </div>
      </form>
    </div>
  );
}
