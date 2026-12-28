"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { MailCheck } from "lucide-react";

import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") || "").trim();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/forgot-password", { email }, { auth: false });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4 py-10">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-xs font-black text-navy-950">AUST</span>
          <span className="text-lg font-extrabold tracking-tight text-white">Innovation Ecosystem</span>
        </Link>
        <Card className="p-6 sm:p-8">
          <div className="flex items-center gap-2 text-navy-900">
            <MailCheck className="h-5 w-5 text-emerald-600" />
            <h1 className="text-xl font-extrabold tracking-tight">Reset your password</h1>
          </div>
          {sent ? (
            <div className="mt-5 space-y-4">
              <Alert tone="success" title="Check your inbox">
                If an active account exists for that email address, a password reset link has been sent. The link
                expires in 30 minutes.
              </Alert>
              <p className="text-xs leading-relaxed text-slate-500">
                In local development without SMTP configured, the reset link is written to the notification record and
                API logs rather than emailed.
              </p>
              <Link href="/login" className="block text-center text-sm font-semibold text-navy-800 hover:underline">
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5 space-y-4">
              <p className="text-sm text-slate-600">Enter your university email and we will send you a secure reset link.</p>
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Field label="University email" required>
                <Input name="email" type="email" required autoComplete="email" placeholder="you@aust.edu.ng" />
              </Field>
              <Button type="submit" loading={busy} className="w-full" size="lg">
                Send reset link
              </Button>
              <p className="text-center text-sm">
                <Link href="/login" className="font-semibold text-navy-800 hover:underline">
                  Back to sign in
                </Link>
              </p>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
