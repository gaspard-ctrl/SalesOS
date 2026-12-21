"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, CircleDashed, Link2, Loader2, MoreHorizontal, RefreshCw } from "lucide-react";
import { COLORS } from "@/app/clients/_components/theme";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import type { ClientRow } from "@/lib/clients/types";
import { THEME_LABEL, type AdoptionTheme } from "@/lib/clients/adoption-types";
import { relationshipOf } from "@/lib/clients/health";
import { accountPrograms } from "@/lib/clients/platform-programs";
import type { CoachingType } from "@/lib/platform/normalize";
import { DEFAULT_PERIOD, PERIODS, parisToday, type PeriodKey } from "@/lib/platform/windows";
import { refreshUsage, useClientAdoption } from "../adoption-client";
import { ExportUsageButton } from "../export-usage-modal";
import { InfoTip } from "../info-tip";
import { PlatformAccountsModal } from "../platform-accounts-modal";
import { ProgramHealthTip, ScoreBar, ThemeTip, UsageTip, scoreColor } from "../score-explain";
import { Card, EmptyState, Tag } from "../ui";
import { AlertsCard } from "./usage/alerts-card";
import { AllKpis } from "./usage/all-kpis";
import { ContractCard, KpiCard, PotentialCard, SatisfactionCard, UsersCard } from "./usage/overview-cards";
import { ProgramSelect, ProgramStrip, ProgramView } from "./usage/program-view";
import { ProgramsCard } from "./usage/programs-card";
import { fmtDateTime, otherType } from "./usage/shared";

// Onglet Usage (refonte du 2026-12-21, maquette "Onglet Usage" validée par
// Arthur) : une page courte, ce qui demande une action d'abord. Scores, alertes
// déclenchées, six KPI, puis Users, Contract, Satisfaction, Potential et
// Programs. "See all KPIs" ouvre le détail (?view=kpis) dans le même onglet.
// Le filtre Program (?program=) montre un programme de la plateforme : jamais
// ceux des échanges, qui vivent dans Knowledge > Program scope.
// Rien n'est affiché pour une donnée que la plateforme n'envoie pas. Tout vient
// de clients.adoption (recalculé chaque nuit) : aucun appel à la plateforme
// depuis l'écran.

type View = "overview" | "kpis";

function SetupBanner({ tone, children }: { tone: "warn" | "info" | "err"; children: React.ReactNode }) {
  const c = tone === "err" ? { bg: COLORS.errBg, fg: COLORS.err } : tone === "warn" ? { bg: COLORS.warnBg, fg: COLORS.warn } : { bg: COLORS.infoBg, fg: COLORS.info };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "10px 14px", borderRadius: 10, background: c.bg, color: c.fg, fontSize: 12.5, lineHeight: 1.5 }}>
      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{children}</span>
    </div>
  );
}

function ScoreMini({ label, score, tip }: { label: string; score: number | null; tip: React.ReactNode }) {
  return (
    <div style={{ flex: "1 1 120px", minWidth: 118, maxWidth: 190 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 6 }}>
        <span style={{ fontSize: 13, color: COLORS.ink2 }}>{label}</span>
        <InfoTip label={`How ${label} is computed`} size={13}>
          {tip}
        </InfoTip>
        <span style={{ marginLeft: "auto", fontSize: 15, fontWeight: 700, color: scoreColor(score), fontVariantNumeric: "tabular-nums" }}>{score ?? "-"}</span>
      </div>
      <ScoreBar score={score} height={5} />
    </div>
  );
}

export function UsageTab({ client, isAdmin, hubspotUrl }: { client: ClientRow; isAdmin: boolean; hubspotUrl: string | null }) {
  const { toast } = useToast();
  const [collecting, setCollecting] = useState(false);
  const { data, error, isLoading, mutate } = useClientAdoption(client.id, { poll: collecting });
  const [period, setPeriod] = useState<PeriodKey>(DEFAULT_PERIOD);
  const [picked, setPicked] = useState<CoachingType | null>(null);
  const [view, setView] = useState<View>("overview");
  const [programId, setProgramId] = useState<number | null>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const reload = () => void mutate();

  // Vue dans ?view=kpis et programme dans ?program= (liens partageables, et
  // clic sur un programme de la liste /clients), lus au montage comme l'onglet.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("view") === "kpis") setView("kpis");
    if (Number(q.get("program"))) setProgramId(Number(q.get("program")));
  }, []);
  const pickProgram = (id: number | null) => {
    setProgramId(id);
    setView("overview");
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("program", String(id));
    else url.searchParams.delete("program");
    url.searchParams.delete("view");
    window.history.replaceState(null, "", url.toString());
    requestAnimationFrame(() => document.getElementById("usage-top")?.scrollIntoView({ block: "start" }));
  };
  const show = (v: View) => {
    setView(v);
    const url = new URL(window.location.href);
    if (v === "kpis") url.searchParams.set("view", v);
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", url.toString());
    requestAnimationFrame(() => document.getElementById("usage-top")?.scrollIntoView({ block: "start" }));
  };

  // Fin de collecte : le calcul a changé depuis le déclenchement (polling 5 s,
  // coupé au plus tard après 3 min).
  const [collectBaseline, setCollectBaseline] = useState<string | null>(null);
  useEffect(() => {
    if (collecting && collectBaseline && data?.adoption?.computed_at && data.adoption.computed_at !== collectBaseline) setCollecting(false);
  }, [collecting, collectBaseline, data]);
  useEffect(() => {
    if (!collecting) return;
    const t = setTimeout(() => setCollecting(false), 3 * 60_000);
    return () => clearTimeout(t);
  }, [collecting]);

  if (isLoading) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: COLORS.ink3, fontSize: 13 }}>
        <Loader2 size={14} className="animate-spin" /> Loading platform usage…
      </div>
    );
  }
  if (error || !data) return <div style={{ color: COLORS.err, fontSize: 13 }}>{error instanceof Error ? error.message : "Could not load the usage"}</div>;
  if (!data.visible) {
    return <EmptyState icon={CircleDashed} tone="neutral" title="Platform usage is not available" text="It is switched off, or still in test with admins." />;
  }

  const adoption = data.adoption;
  const startCollect = () => {
    setCollectBaseline(adoption?.computed_at ?? "__none");
    setCollecting(true);
  };

  async function onRefresh() {
    setRefreshing(true);
    try {
      await refreshUsage(client.id);
      toast("Collecting usage from the platform, the tab updates in about a minute.", "success");
      startCollect();
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not refresh", "error");
    } finally {
      setRefreshing(false);
    }
  }

  const refreshBlocked =
    data.links.length === 0 ? "Link a platform account first" : !data.key_configured ? "The platform key is not set on the server" : data.cooldown_ms > 0 ? `Refreshed less than an hour ago (${Math.ceil(data.cooldown_ms / 60_000)} min left)` : null;
  const menu = isAdmin ? (
    <DropdownMenu
      width={280}
      trigger={({ toggle, ref, open }) => (
        <button ref={ref} type="button" className="ch-btn ch-btn-sm ch-btn-icon-only" aria-label="Platform accounts and refresh" aria-expanded={open} onClick={toggle}>
          {refreshing || collecting ? <Loader2 size={15} className="animate-spin" /> : <MoreHorizontal size={15} />}
        </button>
      )}
      groups={[
        {
          items: [
            { key: "accounts", label: "Platform accounts", description: data.links.length ? data.links.map((l) => l.name).join(", ") : "No account linked yet", icon: Link2, onSelect: () => setAccountsOpen(true) },
            { key: "refresh", label: "Refresh usage", description: refreshBlocked ?? "Collect this client's figures, ratings and programs now", icon: RefreshCw, disabled: refreshing || refreshBlocked !== null, onSelect: () => void onRefresh() },
          ],
        },
      ]}
    />
  ) : null;
  // Export à part, visible de tous ; le menu "..." reste réservé aux admins.
  // Onglet filtré sur un programme : l'export s'ouvre par programme.
  const actionsFor = (program?: { id: number; name: string }) => (
    <>
      <ExportUsageButton client={{ id: client.id, name: client.company_name }} program={program} />
      {menu}
    </>
  );
  const actions = actionsFor();

  const modals = (
    <>
      {accountsOpen && (
        <PlatformAccountsModal
          clientId={client.id}
          clientName={client.company_name}
          onClose={() => setAccountsOpen(false)}
          onChanged={() => {
            reload();
            startCollect();
          }}
        />
      )}
    </>
  );

  const banners = (
    <>
      {data.setup_error && <SetupBanner tone="err">{data.setup_error}</SetupBanner>}
      {!data.key_configured && isAdmin && <SetupBanner tone="warn">PLATFORM_KPI_API_KEY is not set on the server: nothing is collected from the platform.</SetupBanner>}
      {adoption?.freshness.stale && <SetupBanner tone="warn">{adoption.freshness.stale} The figures below are the last ones collected.</SetupBanner>}
      {adoption && adoption.data_gaps.length > 0 && !adoption.freshness.stale && <SetupBanner tone="info">{adoption.data_gaps.join(" ")}</SetupBanner>}
    </>
  );

  if (data.links.length === 0 || !adoption) {
    const unlinked = data.links.length === 0;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {banners}
        <Card>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>{actions}</div>
          <div style={{ padding: "4px 4px 22px", textAlign: "center" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>{unlinked ? "Not linked to the Coachello platform yet" : collecting ? "Collecting the usage…" : "Usage not computed yet"}</div>
            <div style={{ fontSize: 13, color: COLORS.ink2, marginTop: 6, lineHeight: 1.5, maxWidth: 560, marginInline: "auto" }}>
              {unlinked
                ? "Link the platform company of this client to see activation, retention and satisfaction, and to add usage to the health score."
                : "The figures arrive with the next nightly collection (03:00, Paris), the scores on Monday. Refresh usage collects both now."}
            </div>
            {isAdmin && unlinked && (
              <button type="button" className="ch-btn ch-btn-primary" style={{ marginTop: 14 }} onClick={() => setAccountsOpen(true)}>
                <Link2 size={14} />
                Link a platform account
              </button>
            )}
          </div>
        </Card>
        {modals}
      </div>
    );
  }

  const programs = accountPrograms({
    programs: adoption.programs,
    clientPrograms: client.programs,
    companyName: client.company_name,
    relationship: client.health ? relationshipOf(client.health).score : null,
    today: parisToday(),
  });
  // Un seul programme : ses chiffres sont ceux du compte, pas de filtre.
  const filterable = programs.length > 1;
  const program = filterable ? programs.find((x) => x.p.program_id === programId) ?? null : null;
  const programSelect = filterable ? <ProgramSelect programs={programs} value={program?.p.program_id ?? null} onChange={pickProgram} /> : null;

  const other = otherType(adoption);
  const type: CoachingType = picked && (picked === adoption.primary_type || picked === other) ? picked : adoption.primary_type;
  const typeSwitch = other ? (
    <div className="ch-seg" role="group" aria-label="Coaching type">
      {(["human", "ai"] as const).map((t) => (
        <button key={t} type="button" aria-pressed={type === t} onClick={() => setPicked(t)}>
          {t === "human" ? "Human" : "AI"}
        </button>
      ))}
    </div>
  ) : null;

  const footer = (
    <div style={{ fontSize: 12, color: COLORS.ink2, lineHeight: 1.5 }}>
      Coachello platform, {data.links.map((l) => l.name).join(", ")}. Figures from {fmtDateTime(adoption.freshness.nightly_at)}, scores from {fmtDateTime(adoption.scores_at ?? adoption.freshness.weekly_at)} (every Monday).
      {adoption.anomalies.length > 0 && ` Data anomalies from the platform: ${adoption.anomalies.join(". ")}.`}
    </div>
  );

  if (program) {
    const { score } = program;
    return (
      <div id="usage-top" style={{ display: "flex", flexDirection: "column", gap: 14, scrollMarginTop: 90 }}>
        <Card padding="14px 20px">
          <div style={{ display: "flex", alignItems: "center", gap: "16px 38px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 9 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>Program health</h2>
              <span style={{ fontSize: 33, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: scoreColor(score.health), fontVariantNumeric: "tabular-nums" }}>{score.health ?? "-"}</span>
              <InfoTip label="How the program health is computed">
                <ProgramHealthTip score={score} />
              </InfoTip>
              {score.reason && <span style={{ fontSize: 12.5, color: COLORS.ink2 }}>{score.reason}</span>}
            </div>
            <div style={{ display: "flex", gap: "14px 32px", flex: "1 1 280px", flexWrap: "wrap" }}>
              <ScoreMini label="Relationship" score={score.relationship} tip={<ProgramHealthTip score={score} />} />
              <ScoreMini label="Usage" score={score.usage} tip={<ProgramHealthTip score={score} />} />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {programSelect}
              {actionsFor({ id: program.p.program_id, name: program.name })}
            </div>
          </div>
        </Card>
        <ProgramStrip name={program.name} onClear={() => pickProgram(null)} />
        {banners}
        <ProgramView adoption={adoption} program={program} />
        {footer}
        {modals}
      </div>
    );
  }

  if (view === "kpis") {
    return (
      <div id="usage-top" style={{ display: "flex", flexDirection: "column", gap: 14, scrollMarginTop: 90 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px 18px", flexWrap: "wrap" }}>
          <button type="button" className="ch-btn ch-btn-sm" onClick={() => show("overview")}>
            <ArrowLeft size={13} />
            Overview
          </button>
          <h2 style={{ margin: 0, flex: 1, fontSize: 21, fontWeight: 700, letterSpacing: "-0.02em", color: COLORS.ink0 }}>All KPIs</h2>
          {typeSwitch}
          {actions}
        </div>
        {banners}
        <AllKpis adoption={adoption} type={type} programs={programs} />
        {footer}
        {modals}
      </div>
    );
  }

  return (
    <div id="usage-top" style={{ display: "flex", flexDirection: "column", gap: 14, scrollMarginTop: 90 }}>
      <Card padding="14px 20px">
        <div style={{ display: "flex", alignItems: "center", gap: "16px 38px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 9 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: COLORS.ink0 }}>Usage</h2>
            <span style={{ fontSize: 33, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: scoreColor(adoption.usage_score), fontVariantNumeric: "tabular-nums" }}>{adoption.usage_score ?? "-"}</span>
            <InfoTip label="How the usage score is computed">
              <UsageTip adoption={adoption} />
            </InfoTip>
            {data.mode === "shadow" && <Tag tone="info">Shadow mode, admins only</Tag>}
          </div>
          <div style={{ display: "flex", gap: "14px 32px", flex: "1 1 420px", flexWrap: "wrap" }}>
            {(["activation", "retention", "satisfaction"] as AdoptionTheme[]).map((t) => (
              <ScoreMini key={t} label={THEME_LABEL[t]} score={adoption.themes[t].score} tip={<ThemeTip theme={adoption.themes[t]} />} />
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {programSelect}
            {typeSwitch}
            <select
              aria-label="Period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodKey)}
              style={{ font: "inherit", fontSize: 12.5, fontWeight: 500, height: 32, padding: "0 8px", border: `1px solid ${COLORS.lineStrong}`, borderRadius: 9, background: COLORS.bgCard, color: COLORS.ink0 }}
            >
              {[...PERIODS].reverse().map((p) => (
                <option key={p.key} value={p.key} disabled={!adoption.usage[type]?.[p.key]}>
                  {p.label}
                </option>
              ))}
            </select>
            {actions}
          </div>
        </div>
      </Card>
      {banners}
      <AlertsCard criteria={adoption.criteria} alerts={data.alerts} clientId={client.id} clientName={client.company_name} onChanged={reload} />
      <KpiCard adoption={adoption} type={type} period={period} onSeeAll={() => show("kpis")} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))", gap: 14 }}>
        <UsersCard adoption={adoption} type={type} period={period} />
        <ContractCard adoption={adoption} hubspotUrl={hubspotUrl} />
        <SatisfactionCard adoption={adoption} type={type} />
        <PotentialCard adoption={adoption} />
      </div>
      <ProgramsCard client={client} adoption={adoption} programs={programs} isAdmin={isAdmin} onChanged={reload} onPick={filterable ? pickProgram : null} />
      {footer}
      {modals}
    </div>
  );
}
