"use client";

import { ArrowRight, BookOpen, Bot, Building2, GraduationCap, Lightbulb, Rocket, ShieldCheck, Sparkles, Target, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { api, API_URL } from "@/lib/api";
import { StartupCard } from "@/components/startup-card";
import type { PublicConfig, Showcase, StartupPublic } from "@/lib/types";
import { formatMoney, truncate } from "@/lib/format";

const STAGES = [
  ["Discovery & Ideation", "Frame a real problem, scan alternatives and articulate a distinctive opportunity."],
  ["Problem Validation", "Test assumptions with real users, document evidence and refine the problem statement."],
  ["Research & Feasibility", "Ground the solution in literature, technical analysis and regulatory reality."],
  ["Solution Design", "Design the product or service, system architecture and value proposition."],
  ["Prototype & MVP", "Build the smallest credible prototype and capture usability feedback."],
  ["Testing & Iteration", "Run structured experiments and iterate on evidence rather than opinion."],
  ["Business Model", "Define customers, revenue logic, costs and unit economics."],
  ["Go-to-Market & IP", "Plan launch, ownership, IP protection and university collaboration terms."],
  ["Impact & Scale", "Demonstrate measurable outcomes and a route to sustainable growth."],
  ["Pitch & Pathway", "Present a defensible venture to panel, mentors, incubators and funders."],
];

export default function LandingPage() {
  const configQuery = useQuery({
    queryKey: ["public-config"],
    queryFn: () => api.get<PublicConfig>("/public/config", { auth: false }),
    retry: 0,
  });
  const showcaseQuery = useQuery({
    queryKey: ["public-showcase"],
    queryFn: () => api.get<Showcase>("/public/showcase", { auth: false }),
    retry: 0,
  });
  const showcase = showcaseQuery.data;
  const config = configQuery.data;

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-navy-950/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-[11px] font-black tracking-tight text-navy-950">
              AUST
            </span>
            <span className="text-sm font-extrabold tracking-tight text-white sm:text-base">Innovation Ecosystem</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-navy-200 md:flex">
            <a href="#journey" className="hover:text-white">
              The 10-stage journey
            </a>
            <Link href="/showcase" className="hover:text-white">
              Showcase
            </Link>
            <Link href="/verify" className="hover:text-white">
              Verify a credential
            </Link>
          </nav>
          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className="rounded-lg px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-bold text-navy-950 transition hover:bg-emerald-400"
            >
              Get started <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-navy-950 text-white">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              "radial-gradient(600px circle at 15% 20%, rgba(16,185,129,0.35), transparent 55%), radial-gradient(500px circle at 85% 30%, rgba(59,130,246,0.35), transparent 55%)",
          }}
        />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-28">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" /> African University of Science and Technology
            </div>
            <h1 className="mt-5 text-4xl font-black leading-tight tracking-tight sm:text-5xl lg:text-6xl">
              From a student idea to a{" "}
              <span className="text-emerald-400">verified innovation venture</span>.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-navy-100 sm:text-lg">
              One guided platform for the full innovation journey: structured stage progression, AI mentors grounded in
              university knowledge, supervisor review, transparent assessment, incubation and a portable Innovation
              Passport.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/register"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-navy-950 transition hover:bg-emerald-400"
              >
                Start your innovation journey <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                Sign in to your workspace
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-navy-200">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-400" /> Role-based access enforced server-side
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Bot className="h-4 w-4 text-emerald-400" /> AI mentors are advisory only
              </span>
              <span className="inline-flex items-center gap-1.5">
                <BookOpen className="h-4 w-4 text-emerald-400" /> {config?.stage_count ?? 10}-stage structured pathway
              </span>
            </div>
          </div>

          <div className="rounded-3xl border border-white/10 bg-white/5 p-6 shadow-2xl backdrop-blur">
            <div className="text-xs font-bold uppercase tracking-widest text-emerald-300">Live ecosystem snapshot</div>
            {showcase ? (
              <dl className="mt-5 grid grid-cols-2 gap-4">
                {[
                  ["Public startups", showcase.stats.public_startups],
                  ["Verified startups", showcase.stats.verified_startups],
                  ["Incubating projects", showcase.stats.incubating_projects],
                  ["Completed projects", showcase.stats.completed_projects],
                  ["Published resources", showcase.stats.published_library_resources],
                  ["Departments", showcase.stats.departments],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-2xl bg-white/5 p-4">
                    <dd className="text-3xl font-black text-white">{String(value ?? 0)}</dd>
                    <dt className="mt-1 text-xs font-medium text-navy-200">{String(label)}</dt>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="mt-5 space-y-3">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-2xl bg-white/10" />
                ))}
              </div>
            )}
            {showcaseQuery.isError ? (
              <p className="mt-4 text-xs leading-relaxed text-amber-200">
                The public API at {API_URL} could not be reached. Start the backend to see live data.
              </p>
            ) : null}
            <div className="mt-5 rounded-2xl border border-white/10 p-4 text-sm text-navy-100">
              <div className="flex items-center gap-2 font-semibold text-white">
                <GraduationCap className="h-4 w-4 text-emerald-400" /> Built for the whole university
              </div>
              <p className="mt-1 text-xs leading-relaxed text-navy-200">
                Students, supervisors, mentors, assessment panels, faculty administrators, the Idea Chancellor and
                university management each get a tailored, permission-aware workspace.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="grid gap-5 md:grid-cols-3">
          {[
            {
              icon: <Lightbulb className="h-5 w-5" />,
              title: "Ideas to projects",
              body: "Submit ideas confidentially, receive structured feedback and convert approved ideas into a project workspace with a 10-stage roadmap.",
            },
            {
              icon: <Bot className="h-5 w-5" />,
              title: "Context-aware AI mentorship",
              body: "Specialist agents route questions to the right mentor, cite university library sources and always mark guidance as advisory.",
            },
            {
              icon: <Target className="h-5 w-5" />,
              title: "Evidence-based assessment",
              body: "Rubric-weighted assessment summaries feed draft grades. Authorised staff approve, moderate and publish official results.",
            },
            {
              icon: <Rocket className="h-5 w-5" />,
              title: "Incubation & funding",
              body: "A deterministic readiness score, incubation applications, funding opportunities and a public showcase for opted-in startups.",
            },
            {
              icon: <BookOpen className="h-5 w-5" />,
              title: "Innovation Passport",
              body: "A verified, shareable record of stages, awards and venture milestones, with a public verification page and downloadable PDF.",
            },
            {
              icon: <TrendingUp className="h-5 w-5" />,
              title: "Decision-ready analytics",
              body: "University, faculty, department and personal dashboards with exports for committee reporting and accreditation.",
            },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-navy-900 text-emerald-400">{f.icon}</div>
              <h3 className="mt-4 text-base font-bold text-slate-900">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="journey" className="bg-slate-50 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <div className="text-xs font-bold uppercase tracking-widest text-emerald-700">The pathway</div>
            <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
              A structured {config?.stage_count ?? 10}-stage innovation journey
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Each stage has learning objectives, completion criteria, required assignments and milestones. Students
              submit work, supervisors review and approve, and every decision is recorded.
            </p>
          </div>
          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STAGES.slice(0, config?.stage_count ?? 10).map(([title, body], index) => (
              <li key={title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-900 text-xs font-bold text-emerald-400">
                  {String(index + 1).padStart(2, "0")}
                </div>
                <div className="mt-3 text-sm font-bold text-slate-900">{title}</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {showcase && showcase.startups.length > 0 ? (
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-emerald-700">Public showcase</div>
              <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Student ventures, opted in</h2>
              <p className="mt-1 text-sm text-slate-600">Only startups that explicitly chose a public listing appear here.</p>
            </div>
            <Link href="/showcase" className="text-sm font-semibold text-navy-800 underline decoration-emerald-500 underline-offset-4">
              View the full showcase
            </Link>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {showcase.startups.slice(0, 3).map((s) => (
              <StartupCard key={s.id} startup={s} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="bg-navy-950 py-14 text-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 sm:px-6 md:flex-row md:items-center">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <Building2 className="h-5 w-5" />
              <span className="text-xs font-bold uppercase tracking-widest">AUST Innovation &amp; Startup Development</span>
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight">Ready to turn your idea into evidence?</h2>
            <p className="mt-1 max-w-xl text-sm text-navy-200">
              Create your student account, publish your first idea and begin the guided journey with mentorship and
              supervision.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/register" className="rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-navy-950 hover:bg-emerald-400">
              Create student account
            </Link>
            <Link href="/verify" className="rounded-xl border border-white/20 px-5 py-3 text-sm font-semibold hover:bg-white/10">
              Verify a credential
            </Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-slate-500 sm:flex-row sm:px-6">
          <span>© {new Date().getFullYear()} African University of Science and Technology · Innovation &amp; Startup Development Ecosystem</span>
          <span className="flex items-center gap-4">
            <Link href="/showcase" className="hover:text-slate-800">Showcase</Link>
            <Link href="/verify" className="hover:text-slate-800">Credential verification</Link>
            <Link href="/login" className="hover:text-slate-800">Staff &amp; student sign in</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
