"use client";

import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, ShieldAlert, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Alert, Badge, Button, Card, Field, Input, PageLoader } from "@/components/ui";
import { ApiError, api, errorMessage } from "@/lib/api";
import { formatDate, titleCase } from "@/lib/format";
import type { VerifyResult } from "@/lib/types";

export function VerifyView({ initialCode = "" }: { initialCode?: string }) {
  const [code, setCode] = useState(initialCode.trim());
  const [submitted, setSubmitted] = useState(initialCode.trim());
  const query = useQuery({
    queryKey: ["verify-credential", submitted],
    queryFn: () => api.get<VerifyResult>(`/verify/${encodeURIComponent(submitted)}`, { auth: false }),
    enabled: submitted.length >= 4,
    retry: 0,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(code.trim());
  }

  const notFound = query.error instanceof ApiError && query.error.status === 404;
  const result = query.data;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-950 text-white">
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          <Link href="/" className="text-xs font-semibold text-navy-200 hover:text-white">← Back to home</Link>
          <div className="mt-4 flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-bold uppercase tracking-widest">Credential verification</span>
          </div>
          <h1 className="mt-2 text-3xl font-black tracking-tight">Verify an AUST Innovation credential</h1>
          <p className="mt-2 text-sm text-navy-200">
            Enter the verification code printed on an Innovation Passport entry or certificate to confirm it was issued
            by the university.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
        <Card className="p-5">
          <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Verification code" className="flex-1">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="AUST-VC-XXXXXXXXXX"
                className="font-mono"
              />
            </Field>
            <Button type="submit" loading={query.isFetching} disabled={code.trim().length < 4}>
              Verify
            </Button>
          </form>
        </Card>

        {query.isFetching ? <PageLoader label="Checking the credential register…" /> : null}

        {notFound ? (
          <Alert tone="warn" title="No verified credential matches this code" className="items-start">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4" />
              <span>
                Double-check the code for typos. If the code is correct, the credential may not exist or has not been
                issued through the AUST verification register.
              </span>
            </div>
          </Alert>
        ) : null}
        {query.isError && !notFound ? <Alert tone="danger" title="Verification unavailable">{errorMessage(query.error)}</Alert> : null}

        {result ? (
          <Card className="overflow-hidden">
            <div className="flex items-center gap-3 border-b border-emerald-200 bg-emerald-50 px-5 py-4">
              <BadgeCheck className="h-8 w-8 text-emerald-600" />
              <div>
                <div className="text-base font-extrabold text-emerald-900">Verified credential</div>
                <p className="text-xs text-emerald-800">
                  This credential was issued by {result.issuer.institution} through the {result.issuer.system}.
                </p>
              </div>
            </div>
            <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Credential</dt>
                <dd className="mt-0.5 text-lg font-bold text-slate-900">{result.credential.title}</dd>
                {result.credential.description ? (
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{result.credential.description}</p>
                ) : null}
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recipient</dt>
                <dd className="mt-0.5 text-sm font-semibold text-slate-900">{result.holder.full_name ?? "—"}</dd>
                <dd className="text-xs text-slate-500">
                  {[result.holder.department, result.holder.faculty].filter(Boolean).join(" · ") || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Credential type</dt>
                <dd className="mt-0.5">
                  <Badge tone="success">{titleCase(result.credential.entry_type)}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Issued</dt>
                <dd className="mt-0.5 text-sm text-slate-800">{formatDate(result.credential.issued_at)}</dd>
                {result.credential.issued_by ? (
                  <dd className="text-xs text-slate-500">By {result.credential.issued_by.full_name}</dd>
                ) : null}
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Verification code</dt>
                <dd className="mt-0.5 break-all font-mono text-xs text-slate-800">{result.verification_code}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Verification record</dt>
                <dd className="mt-0.5 break-all text-xs text-slate-600">{result.verification_url}</dd>
              </div>
            </dl>
          </Card>
        ) : null}

        {!submitted ? (
          <p className="text-center text-xs text-slate-500">
            Tip: verification URLs have the form <span className="font-mono">/verify/AUST-VC-XXXXXXXXXX</span>.
          </p>
        ) : null}
      </main>
    </div>
  );
}
