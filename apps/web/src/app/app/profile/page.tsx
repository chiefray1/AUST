"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  Smartphone,
  UserCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PageHeader,
  Textarea,
} from "@/components/ui";
import { useToast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api";
import { primaryRoleLabel, useAuthStore } from "@/lib/auth-store";
import { formatDateTime, initials, titleCase } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import type { User } from "@/lib/types";

interface MfaSetup {
  secret: string;
  otpauth_uri: string;
  enabled: boolean;
}

export default function ProfilePage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const clear = useAuthStore((s) => s.clear);
  const clearMfaEnrollmentRequired = useAuthStore((s) => s.clearMfaEnrollmentRequired);
  const mfaEnrollmentRequired = useAuthStore((s) => s.mfaEnrollmentRequired);
  const toast = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [enableCode, setEnableCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  if (!user) return null;

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const payload: Record<string, string | null> = {
      full_name: String(fd.get("full_name") || "").trim(),
      phone: String(fd.get("phone") || "").trim() || null,
    };
    const ok = await run(async () => {
      const updated = await api.patch<User>("/auth/me", payload);
      setUser(updated);
    }, "Profile updated.");
    if (!ok) return;
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const current = String(fd.get("current_password") || "");
    const next = String(fd.get("new_password") || "");
    const confirm = String(fd.get("confirm_password") || "");
    if (next !== confirm) {
      toast.error("The new passwords do not match.");
      return;
    }
    const ok = await run(async () => {
      await api.post("/auth/change-password", { current_password: current, new_password: next });
    }, "Password changed. Please sign in again.");
    if (!ok) return;
    form.reset();
    // Changing the password revokes all refresh tokens, so the session must end.
    clear();
    queryClient.clear();
    router.replace("/login");
  }

  async function startMfaSetup() {
    setMfaBusy(true);
    try {
      const res = await api.post<MfaSetup>("/auth/mfa/setup");
      setSetup(res);
      setEnableCode("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function enableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMfaBusy(true);
    try {
      await api.post("/auth/mfa/enable", { code: enableCode.trim() });
      toast.success("Multi-factor authentication enabled.");
      setSetup(null);
      setEnableCode("");
      const me = await api.get<User>("/auth/me");
      setUser(me);
      clearMfaEnrollmentRequired();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function disableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMfaBusy(true);
    try {
      await api.post("/auth/mfa/disable", { password: disablePassword, code: disableCode.trim() });
      toast.success("Multi-factor authentication disabled.");
      setDisablePassword("");
      setDisableCode("");
      const me = await api.get<User>("/auth/me");
      setUser(me);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function signOut() {
    try {
      await api.post("/auth/logout");
    } catch {
      // The local session is cleared regardless.
    }
    clear();
    queryClient.clear();
    router.replace("/login");
  }

  return (
    <div>
      <PageHeader
        eyebrow="Account"
        title="Profile & security"
        description="Manage your personal details, password and multi-factor authentication."
      />

      {mfaEnrollmentRequired && !user.mfa_enabled ? (
        <Alert tone="warn" className="mb-5" title="Multi-factor authentication is required for your role">
          Your role requires TOTP multi-factor authentication. Set it up below using an authenticator app (Google Authenticator, Authy,
          1Password, Microsoft Authenticator, etc.) to secure your account.
        </Alert>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-navy-900 text-lg font-extrabold text-white">
              {initials(user.full_name)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-lg font-extrabold text-slate-900">{user.full_name}</div>
              <div className="truncate text-xs text-slate-500">{user.email}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {user.roles.map((r) => (
                  <Badge key={r.name} tone="info">
                    {r.label}
                  </Badge>
                ))}
                {user.roles.length === 0 && user.role ? <Badge tone="info">{titleCase(user.role)}</Badge> : null}
              </div>
            </div>
          </div>
          <dl className="mt-5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Primary role</dt>
              <dd className="font-semibold text-slate-800">{primaryRoleLabel(user)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Account status</dt>
              <dd>
                <Badge tone={user.is_active ? "success" : "danger"}>{user.is_active ? "Active" : "Inactive"}</Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Email verified</dt>
              <dd>
                <Badge tone={user.is_verified ? "success" : "neutral"}>{user.is_verified ? "Verified" : "Not verified"}</Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">MFA</dt>
              <dd>
                <Badge tone={user.mfa_enabled ? "success" : "warn"}>{user.mfa_enabled ? "Enabled" : "Not enabled"}</Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Last login</dt>
              <dd className="font-semibold text-slate-800">{user.last_login_at ? formatDateTime(user.last_login_at) : "—"}</dd>
            </div>
          </dl>
          {user.student_profile ? (
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              <div className="font-bold uppercase tracking-wide text-slate-400">Student record</div>
              <div className="mt-1">{user.student_profile.programme ?? "Programme"}</div>
              <div>
                {user.student_profile.matric_number} · {user.student_profile.department ?? "—"}
              </div>
              <div>
                {titleCase(user.student_profile.level)} · {user.student_profile.current_session ?? "No active session"}
              </div>
            </div>
          ) : null}
          {user.staff_profile ? (
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              <div className="font-bold uppercase tracking-wide text-slate-400">Staff record</div>
              <div className="mt-1">
                {user.staff_profile.title ? `${user.staff_profile.title} · ` : ""}
                {user.staff_profile.staff_number}
              </div>
              <div>
                {user.staff_profile.department ?? "—"} · {user.staff_profile.faculty ?? "—"}
              </div>
            </div>
          ) : null}
          <Button variant="outline" className="mt-5 w-full" onClick={signOut}>
            <LogOut className="h-4 w-4" /> Sign out
          </Button>
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <UserCircle className="h-4 w-4 text-emerald-600" /> Personal details
            </h2>
            <form onSubmit={saveProfile} className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Full name" required>
                  <Input name="full_name" defaultValue={user.full_name} required minLength={2} maxLength={200} />
                </Field>
                <Field label="Phone">
                  <Input name="phone" defaultValue={user.phone ?? ""} maxLength={40} placeholder="+234…" />
                </Field>
              </div>
              <Field label="Email address" hint="Contact the ICT / innovation office administrator to change your sign-in email.">
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input value={user.email} disabled className="pl-9" />
                </div>
              </Field>
              <div className="flex justify-end">
                <Button type="submit" loading={busy}>
                  <Save className="h-4 w-4" /> Save profile
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <KeyRound className="h-4 w-4 text-emerald-600" /> Change password
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Password must be at least 8 characters and include upper-case, lower-case and a number. Changing your password signs out
              all other sessions.
            </p>
            <form onSubmit={changePassword} className="mt-4 space-y-4">
              <Field label="Current password" required>
                <Input name="current_password" type="password" required autoComplete="current-password" />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="New password" required>
                  <Input name="new_password" type="password" required minLength={8} autoComplete="new-password" />
                </Field>
                <Field label="Confirm new password" required>
                  <Input name="confirm_password" type="password" required minLength={8} autoComplete="new-password" />
                </Field>
              </div>
              <div className="flex justify-end">
                <Button type="submit" loading={busy} variant="outline">
                  <KeyRound className="h-4 w-4" /> Update password
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Multi-factor authentication (TOTP)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Add a time-based one-time code from an authenticator app to your sign-in. Privileged roles require MFA when the
              institution enables enforcement.
            </p>

            {user.mfa_enabled ? (
              <div className="mt-4 space-y-4">
                <Alert tone="success" title="MFA is active">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Your account is protected with an authenticator app.
                  </span>
                </Alert>
                {!mfaEnrollmentRequired ? (
                  <form onSubmit={disableMfa} className="space-y-3 rounded-xl border border-rose-100 bg-rose-50/40 p-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-rose-800">
                      <AlertTriangle className="h-4 w-4" /> Disable MFA
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Account password" required>
                        <Input
                          type="password"
                          value={disablePassword}
                          onChange={(e) => setDisablePassword(e.target.value)}
                          required
                          autoComplete="current-password"
                        />
                      </Field>
                      <Field label="Authenticator code" required hint="6-digit code from your app.">
                        <Input
                          value={disableCode}
                          onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                          required
                          inputMode="numeric"
                          placeholder="123456"
                        />
                      </Field>
                    </div>
                    <div className="flex justify-end">
                      <Button type="submit" variant="danger" loading={mfaBusy} disabled={disableCode.length < 6 || !disablePassword}>
                        Disable MFA
                      </Button>
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-slate-500">Your role requires MFA, so it cannot be disabled.</p>
                )}
              </div>
            ) : setup ? (
              <div className="mt-4 space-y-4">
                <Alert tone="info" title="Step 1 — add the key to your authenticator app">
                  Use the setup key below in your authenticator app, or paste the <span className="font-mono">otpauth://</span> URI into a
                  desktop authenticator.
                </Alert>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Setup key</div>
                  <div className="mt-1 break-all font-mono text-sm font-bold tracking-wider text-navy-900">{setup.secret}</div>
                  <div className="mt-3 text-[11px] font-bold uppercase tracking-wide text-slate-400">OTPAUTH URI</div>
                  <Textarea readOnly value={setup.otpauth_uri} rows={2} className="mt-1 font-mono text-[11px]" />
                </div>
                <form onSubmit={enableMfa} className="space-y-3">
                  <Field label="Step 2 — enter the 6-digit code from your app" required>
                    <div className="flex gap-2">
                      <Input
                        value={enableCode}
                        onChange={(e) => setEnableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        inputMode="numeric"
                        placeholder="123456"
                        required
                        className="max-w-[180px] text-center font-mono text-lg tracking-[0.3em]"
                      />
                      <Button type="submit" loading={mfaBusy} disabled={enableCode.length < 6}>
                        <CheckCircle2 className="h-4 w-4" /> Verify & enable
                      </Button>
                    </div>
                  </Field>
                </form>
                <Button variant="ghost" size="sm" onClick={() => setSetup(null)}>
                  Cancel setup
                </Button>
              </div>
            ) : (
              <div className="mt-4">
                <Button variant="outline" loading={mfaBusy} onClick={startMfaSetup}>
                  <Smartphone className="h-4 w-4" /> Set up authenticator app
                </Button>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
