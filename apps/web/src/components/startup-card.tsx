import { formatMoney, truncate } from "@/lib/format";
import type { StartupPublic } from "@/lib/types";

export function StartupCard({ startup }: { startup: StartupPublic }) {
  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-base font-bold text-slate-900">{startup.startup_name}</h3>
          <div className="mt-0.5 text-xs text-slate-500">
            {startup.sector || "General"} · {startup.stage}
          </div>
        </div>
        <span
          className={
            startup.registration_verified
              ? "rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700"
              : "rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500"
          }
        >
          {startup.registration_verified ? "Registration verified" : "Not verified"}
        </span>
      </div>
      <p className="mt-3 flex-1 text-sm leading-relaxed text-slate-600">{truncate(startup.description || startup.tagline, 180) || "No description provided."}</p>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-slate-500">Team</dt>
          <dd className="font-bold text-slate-800">{startup.team_size}</dd>
        </div>
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-slate-500">Funding raised</dt>
          <dd className="font-bold text-slate-800">{formatMoney(startup.funding_raised)}</dd>
        </div>
      </dl>
      {startup.website ? (
        <a
          href={startup.website}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-3 truncate text-xs font-semibold text-navy-700 underline decoration-emerald-500 underline-offset-2"
        >
          {startup.website}
        </a>
      ) : null}
    </div>
  );
}
