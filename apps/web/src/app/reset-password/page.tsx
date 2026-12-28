"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";

import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { useInitialQueryParam } from "@/lib/hooks";

export default function ResetPasswordPage() {
  const token = useInitialQueryParam("token");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const newPassword = String(fd.get("password") || "");
    const confirm = String(fd.get("confirm") || "");
    if (newPassword !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.post("/auth/reset-password", { token: token.trim(), new_password: newPassword }, { auth: false });
      setDone(true);
      toast.success("Password updated. Sign in with your new password.");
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
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <h1 className="text-xl font-extrabold tracking-tight">Choose a new password</h1>
          </div>
          {done ? (
            <div className="mt-5 space-y-4">
              <Alert tone="success">Your password has been reset. You can now sign in.</Alert>
              <Link
                href="/login"
                className="flex h-11 w-full items-center justify-center rounded-xl bg-navy-900 text-sm font-semibold text-white hover:bg-navy-800"
              >
                Go to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5 space-y-4">
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Field label="Reset token" required hint="Paste the token from your reset link if it was not filled automatically.">
                <Input name="token" value={token} readOnly className="font-mono text-xs" />
              </Field>
              <Field label="New password" required>
                <Input name="password" type="password" required minLength={8} autoComplete="new-password" />
              </Field>
              <Field label="Confirm new password" required>
                <Input name="confirm" type="password" required minLength={8} autoComplete="new-password" />
              </Field>
              <Button type="submit" loading={busy} className="w-full" size="lg" disabled={!token}>
                Reset password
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
