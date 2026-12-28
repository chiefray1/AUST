"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, LogIn, ShieldCheck } from "lucide-react";

import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { useToast } from "@/components/toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuthStore } from "@/lib/auth-store";
import type { LoginResponse, TokenResponse } from "@/lib/types";

function isMfaChallenge(res: LoginResponse): res is { mfa_required: true; mfa_token: string } {
  return (res as { mfa_required?: boolean }).mfa_required === true;
}

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const hydrated = useAuthStore((s) => s.hydrated);
  const user = useAuthStore((s) => s.user);
  const setSession = useAuthStore((s) => s.setSession);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (hydrated && user) router.replace("/app");
  }, [hydrated, user, router]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await api.post<LoginResponse>("/auth/login", { email: email.trim(), password }, { auth: false });
      if (isMfaChallenge(data)) {
        setMfaToken(data.mfa_token);
        setCode("");
        toast.info("Enter the 6-digit code from your authenticator app.");
        return;
      }
      completeLogin(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setBusy(true);
    try {
      const data = await api.post<TokenResponse>(
        "/auth/mfa/verify",
        { mfa_token: mfaToken, code: code.trim() },
        { auth: false },
      );
      completeLogin(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function completeLogin(data: TokenResponse) {
    setSession(data);
    const mustEnroll = Boolean(data.mfa_enrollment_required);
    toast.success(`Welcome back, ${data.user.full_name.split(" ")[0]}.`);
    router.replace(mustEnroll ? "/app/profile?mfa=setup" : "/app");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4 py-10">
      <div
        className="pointer-events-none fixed inset-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(600px circle at 10% 10%, rgba(16,185,129,0.25), transparent 45%), radial-gradient(600px circle at 90% 80%, rgba(59,130,246,0.25), transparent 45%)",
        }}
      />
      <div className="relative w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-xs font-black text-navy-950">AUST</span>
          <span className="text-lg font-extrabold tracking-tight text-white">Innovation Ecosystem</span>
        </Link>
        <Card className="p-6 sm:p-8">
          {mfaToken ? (
            <form onSubmit={submitMfa} className="space-y-4">
              <div className="flex items-center gap-2 text-navy-900">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <h1 className="text-xl font-extrabold tracking-tight">Two-factor verification</h1>
              </div>
              <p className="text-sm text-slate-600">
                Enter the 6-digit code from your authenticator app for <strong>{email}</strong>.
              </p>
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Field label="Authentication code" required>
                <Input
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="text-center text-lg font-bold tracking-[0.4em]"
                />
              </Field>
              <Button type="submit" loading={busy} className="w-full" size="lg" disabled={code.length !== 6}>
                Verify and sign in
              </Button>
              <button
                type="button"
                className="w-full text-center text-sm font-semibold text-slate-600 hover:text-slate-900"
                onClick={() => {
                  setMfaToken(null);
                  setError(null);
                }}
              >
                Use a different account
              </button>
            </form>
          ) : (
            <form onSubmit={submitCredentials} className="space-y-4">
              <div>
                <div className="flex items-center gap-2 text-navy-900">
                  <LogIn className="h-5 w-5 text-emerald-600" />
                  <h1 className="text-xl font-extrabold tracking-tight">Sign in</h1>
                </div>
                <p className="mt-1 text-sm text-slate-600">Access your innovation workspace.</p>
              </div>
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Field label="University email" required>
                <Input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@aust.edu.ng"
                />
              </Field>
              <Field label="Password" required>
                <Input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </Field>
              <div className="flex justify-end">
                <Link href="/forgot-password" className="text-xs font-semibold text-navy-700 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <Button type="submit" loading={busy} className="w-full" size="lg">
                <KeyRound className="h-4 w-4" /> Sign in
              </Button>
              <p className="text-center text-sm text-slate-600">
                New student?{" "}
                <Link href="/register" className="font-semibold text-navy-800 hover:underline">
                  Create an account
                </Link>
              </p>
            </form>
          )}
        </Card>
        <p className="mt-5 text-center text-xs leading-relaxed text-navy-300">
          Staff accounts are provisioned by the university administrator. Privileged roles require multi-factor
          authentication.
        </p>
      </div>
    </div>
  );
}
