"use client";

import { useQuery } from "@tanstack/react-query";
import { Award, BadgeCheck, BookMarked, Download, GraduationCap } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { Alert, Badge, Button, Card, EmptyState, PageLoader } from "@/components/ui";
import { ApiError, api, downloadFile, errorMessage } from "@/lib/api";
import { formatDate, titleCase } from "@/lib/format";
import type { Passport, PassportEntry } from "@/lib/types";

function entryIcon(entry: PassportEntry) {
  if (entry.entry_type === "stage") return <GraduationCap className="h-4 w-4" />;
  if (entry.verified) return <BadgeCheck className="h-4 w-4" />;
  return <BookMarked className="h-4 w-4" />;
}

export default function PublicPassportPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === "string" ? params.token : "";
  const query = useQuery({
    queryKey: ["public-passport", token],
    queryFn: () => api.get<Passport>(`/passport/public/${encodeURIComponent(token)}`, { auth: false }),
    enabled: Boolean(token),
    retry: 0,
  });
  const passport = query.data;
  const notFound = query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 403);

  async function downloadPdf() {
    try {
      await downloadFile(`/passport/public/${encodeURIComponent(token)}/pdf`, "AUST-Innovation-Passport.pdf");
    } catch (err) {
      window.alert(errorMessage(err));
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-950 text-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-[11px] font-black text-navy-950">AUST</span>
            <span className="text-sm font-extrabold tracking-tight">Innovation Passport</span>
          </Link>
          <Link href="/verify" className="text-xs font-semibold text-navy-200 hover:text-white">Verify a credential</Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {query.isLoading ? <PageLoader label="Loading public passport…" /> : null}
        {notFound ? (
          <Alert tone="warn" title="This passport is not publicly available">
            The link may be invalid or the holder has set their passport visibility to private.
          </Alert>
        ) : null}
        {query.isError && !notFound ? <Alert tone="danger" title="Could not load passport">{errorMessage(query.error)}</Alert> : null}

        {passport ? (
          <div className="space-y-5">
            <Card className="overflow-hidden">
              <div className="bg-navy-900 px-6 py-7 text-white">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-400">AUST Innovation Passport</div>
                    <h1 className="mt-1.5 text-2xl font-black tracking-tight sm:text-3xl">{passport.holder.full_name}</h1>
                    <p className="mt-1 text-sm text-navy-200">
                      {[passport.holder.department, passport.holder.faculty].filter(Boolean).join(" · ") || "African University of Science and Technology"}
                    </p>
                    {passport.headline ? <p className="mt-2 max-w-2xl text-sm font-medium text-emerald-100">{passport.headline}</p> : null}
                  </div>
                  <div className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-right">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-navy-300">Passport number</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-white">{passport.passport_number}</div>
                  </div>
                </div>
                {passport.bio ? <p className="mt-4 max-w-3xl text-sm leading-relaxed text-navy-100">{passport.bio}</p> : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                <div className="flex flex-wrap gap-2 text-xs">
                  {Object.entries(passport.stats || {})
                    .filter(([, v]) => typeof v === "number")
                    .map(([k, v]) => (
                      <span key={k} className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">
                        {titleCase(k)}: {v as number}
                      </span>
                    ))}
                </div>
                <Button variant="outline" size="sm" onClick={downloadPdf}>
                  <Download className="h-4 w-4" /> Download PDF
                </Button>
              </div>
            </Card>

            <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
              <Card className="overflow-hidden">
                <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
                  <Award className="h-5 w-5 text-emerald-600" />
                  <h2 className="text-base font-bold text-slate-900">Verified &amp; public entries</h2>
                </div>
                {passport.entries.length === 0 ? (
                  <div className="p-5">
                    <EmptyState title="No public entries yet" description="Only entries the holder marked public are displayed here." />
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {passport.entries.map((entry) => (
                      <li key={entry.id} className="px-5 py-4">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                            {entryIcon(entry)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-slate-900">{entry.title}</h3>
                              <Badge tone="neutral">{titleCase(entry.entry_type)}</Badge>
                              {entry.verified ? <Badge tone="success">Verified</Badge> : null}
                            </div>
                            {entry.description ? <p className="mt-1 text-sm leading-relaxed text-slate-600">{entry.description}</p> : null}
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                              {entry.occurred_on ? <span>{formatDate(entry.occurred_on)}</span> : null}
                              {entry.stage_number ? <span>Stage {entry.stage_number}</span> : null}
                              {entry.verification_code ? (
                                <Link
                                  href={`/verify/${encodeURIComponent(entry.verification_code)}`}
                                  className="font-mono font-semibold text-navy-700 underline decoration-emerald-500 underline-offset-2"
                                >
                                  {entry.verification_code}
                                </Link>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <div className="space-y-5">
                {passport.projects && passport.projects.length > 0 ? (
                  <Card className="p-5">
                    <h2 className="text-sm font-bold text-slate-900">Innovation projects</h2>
                    <ul className="mt-3 space-y-3">
                      {passport.projects.map((p) => (
                        <li key={p.id} className="rounded-xl border border-slate-200 p-3">
                          <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">{p.project_code}</div>
                          <div className="text-sm font-semibold text-slate-900">{p.title}</div>
                          <div className="mt-1 text-xs text-slate-500">
                            Stage {p.current_stage} · {p.status.replace(/_/g, " ")}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}
                <Card className="p-5 text-xs leading-relaxed text-slate-500">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <BadgeCheck className="h-4 w-4 text-emerald-600" /> About this record
                  </div>
                  <p className="mt-2">
                    Entries marked <strong>Verified</strong> were issued or endorsed by authorised AUST staff and carry a
                    unique verification code. Follow any code to confirm its authenticity against the university register.
                  </p>
                </Card>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
