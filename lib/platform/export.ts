// Export des données plateforme : une ligne par entreprise, une colonne par
// chiffre (bouton "Export CSV" de l'onglet Usage, /api/platform/export, outil
// get_platform_companies). Lit les snapshots stockés, jamais l'API plateforme.
//
// Ce que chaque entreprise a :
//   - toutes : chiffres actuels human et AI (snapshot de la nuit) ;
//   - reliées à une fiche client : en plus les périodes, les notes et les
//     programmes. Une entreprise non reliée a ces cellules vides, et la colonne
//     "Periods, ratings and programs" dit pourquoi : jamais un 0 trompeur.
// Règles de lecture des chiffres : lib/platform/normalize.ts.

import { db } from "@/lib/db";
import type { SnapshotRow } from "@/lib/clients/adoption";
import type { CsvCell } from "@/lib/csv/write";
import { pct, usageFromRaw, type CoachingType, type RawKpiRow } from "./normalize";
import { loadCompanies, loadLatestSnapshots, loadLinks, loadPrograms, type PlatformCompanyRow, type ProgramRow } from "./store";
import { parisToday, type WindowKey } from "./windows";

export type ExportColumn = { key: string; label: string };
export type PlatformExport = {
  columns: ExportColumn[];
  rows: Array<{ company_id: number; name: string; cells: Record<string, CsvCell> }>;
};

/** Entreprise proposée dans le choix de l'export. */
export type ExportCompany = {
  company_id: number;
  name: string;
  human_users: number | null;
  ai_users: number | null;
  linked_client: { id: string; name: string } | null;
  status: string;
};

type Field = [key: string, label: string];

const KPI_FIELDS: Field[] = [
  ["total_users", "Enrolled users"],
  ["users_with_atleast_a_session", "Users who started"],
  ["start_rate", "Start rate (%)"],
  ["engaged_30d_count", "First session within 30 days of enrollment"],
  ["engagement_rate_30d", "First session within 30 days of enrollment (%)"],
  ["engaged_60d_count", "First session within 60 days of enrollment"],
  ["engagement_rate_60d", "First session within 60 days of enrollment (%)"],
  ["avg_days_to_first_session", "Average days to first session"],
  ["avg_sessions_per_started_user", "Sessions per started user"],
  // Même valeur en human et en AI côté plateforme : le type est ignoré.
  ["single_session_no_followup", "Stopped after one session (not split human / AI)"],
  ["onboarding_started", "Onboarding started"],
  ["onboarding_completed", "Onboarding completed"],
];
// La plateforme ne les calcule pas en AI : elle rend 0 (ou null), lu comme une
// vraie absence. Colonnes absentes du bloc AI.
const STATUS_FIELDS: Field[] = [
  ["not_started_count", "Status: not started"],
  ["ongoing_count", "Status: ongoing"],
  ["completed_count", "Status: completed"],
  ["paused_count", "Status: paused"],
];
const COACH_FIELDS: Field[] = [
  ["clients_coachello_coaches", "Users with a Coachello coach"],
  ["clients_internal_coaches", "Users with the client's own coach"],
];
// État du compte, identique quelle que soit la période : bloc actuel seulement.
const CREDIT_FIELDS: Field[] = [
  ["subscription_method", "Subscription method"],
  ["credits_total", "Credits purchased"],
  ["credits_used", "Credits used"],
  ["credits_remaining", "Credits remaining"],
  ["consumption_rate", "Credits used (%)"],
];
// Nommage inversé côté API : _internal = coachs Coachello, _external = coachs du client.
const RATING_FIELDS: Field[] = [
  ["avg_session_rating", "Session rating"],
  ["session_rating_count", "Session ratings (count)"],
  ["avg_session_rating_internal", "Session rating, Coachello coaches"],
  ["session_rating_count_internal", "Session ratings, Coachello coaches (count)"],
  ["avg_session_rating_external", "Session rating, client's own coaches"],
  ["session_rating_count_external", "Session ratings, client's own coaches (count)"],
  ["avg_platform_rating", "Platform rating"],
  ["platform_rating_count", "Platform ratings (count)"],
  ["avg_ai_rating", "AI rating"],
  ["ai_rating_count", "AI ratings (count)"],
];
const KNOWN = new Set(["company_id", "company_name", "empty", ...[...KPI_FIELDS, ...STATUS_FIELDS, ...COACH_FIELDS, ...CREDIT_FIELDS, ...RATING_FIELDS].map(([k]) => k)]);

// Sur une période, les chiffres portent sur la cohorte INSCRITE dans la période,
// pas sur une activité récente ; seuls les statuts suivent les sessions de la
// période (un statut "ongoing" peut donc dépasser les inscrits). Le titre de
// chaque colonne dit lequel des deux.
const KPI_WINDOWS: Array<[WindowKey, string]> = [
  ["all", "Current"],
  ["d30", "Enrolled in last 30 days"],
  ["d90", "Enrolled in last 90 days"],
  ["contract", "Enrolled since contract start"],
  ["cohort_mature", "Enrolled 31 to 120 days ago"],
];
const STATUS_TITLE: Partial<Record<WindowKey, string>> = {
  d30: "Sessions in last 30 days",
  d90: "Sessions in last 90 days",
  contract: "Sessions since contract start",
  cohort_mature: "Sessions 31 to 120 days ago",
};
const RATING_WINDOWS: Array<[WindowKey, string]> = [
  ["all", "All time"],
  ["d30", "Last 30 days"],
  ["d90", "Last 90 days"],
  ["d90_prev", "Previous 90 days"],
  ["contract", "Contract to date"],
];

const TYPES: Array<[CoachingType, string]> = [
  ["human", "Human"],
  ["ai", "AI"],
];

const IDENTITY: ExportColumn[] = [
  { key: "company_id", label: "Platform company ID" },
  { key: "name", label: "Platform company" },
  { key: "client", label: "Linked client" },
  { key: "status", label: "Status on the platform" },
  { key: "as_of", label: "Current figures as of" },
  { key: "detail", label: "Periods, ratings and programs" },
];
const PROGRAMS: ExportColumn[] = [
  { key: "programs.count", label: "Programs" },
  { key: "programs.launched", label: "Programs launched" },
  { key: "programs.archived", label: "Programs archived" },
  { key: "programs.detail", label: "Program details" },
];
const ANOMALIES: ExportColumn = { key: "anomalies", label: "Data anomalies" };

type Block = { prefix: string; title: string; source: "kpi" | "ratings"; type: CoachingType | "all"; window: WindowKey; fields: Field[] };

function blocks(): Block[] {
  const kpi = KPI_WINDOWS.flatMap(([window, w]) =>
    TYPES.map(
      ([type, t]): Block => ({
        prefix: `${type}.${window}`,
        title: `${t} - ${w}`,
        source: "kpi",
        type,
        window,
        fields: type === "ai" ? KPI_FIELDS : [...KPI_FIELDS, ...COACH_FIELDS, ...STATUS_FIELDS, ...(window === "all" ? CREDIT_FIELDS : [])],
      }),
    ),
  );
  const ratings = RATING_WINDOWS.map(
    ([window, w]): Block => ({ prefix: `ratings.${window}`, title: `Ratings - ${w}`, source: "ratings", type: "all", window, fields: RATING_FIELDS }),
  );
  // Tout ce qui est actuel d'abord, puis les périodes.
  const all = [...kpi, ...ratings];
  return [...all.filter((b) => b.window === "all"), ...all.filter((b) => b.window !== "all")];
}

function companyStatus(c: PlatformCompanyRow): string {
  if (c.excluded) return `Excluded: ${c.excluded_reason ?? "test or internal account"}`;
  if (c.missing_runs >= 2) return "Expired";
  return "Active";
}

function value(raw: unknown): CsvCell {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number" || typeof raw === "string") return raw;
  return typeof raw === "boolean" ? (raw ? "Yes" : "No") : JSON.stringify(raw);
}

function programText(p: ProgramRow, snapshots: SnapshotRow[]): string {
  const usage = TYPES.flatMap(([type, label]) => {
    const s = snapshots.find((x) => x.program_id === p.program_id && x.coaching_type === type);
    if (!s) return [];
    const u = usageFromRaw(s.payload as RawKpiRow);
    const rate = pct(u.started, u.enrolled);
    return [`${label}: ${u.enrolled} enrolled, ${u.started} started${rate === null ? "" : ` (${rate}%)`}`];
  });
  const state = p.is_archived ? "archived" : p.launched ? "launched" : "not launched";
  const facts = [`#${p.program_id}`, p.coaching_type, state, p.start_date ? `from ${p.start_date.slice(0, 10)}` : null, ...usage];
  return `${p.program_name ?? "Unnamed program"} [${facts.filter(Boolean).join("; ")}]`;
}

/** Construit l'export à partir des lignes lues en base (pur). */
export function buildPlatformExport(input: {
  companies: PlatformCompanyRow[];
  snapshots: SnapshotRow[];
  programs: ProgramRow[];
  clientOf: Map<number, { id: string; name: string }>;
}): PlatformExport {
  const byCompany = new Map<number, SnapshotRow[]>();
  for (const s of input.snapshots) byCompany.set(s.company_id, [...(byCompany.get(s.company_id) ?? []), s]);

  // Champ que la plateforme ajoute un jour : exporté sous son nom brut, sans
  // attendre une mise à jour du code.
  const layout = blocks().map((b) => {
    const extra = new Set<string>();
    for (const s of input.snapshots) {
      if (s.source !== b.source || s.program_id !== 0 || s.coaching_type !== b.type || s.window_key !== b.window) continue;
      for (const [k, v] of Object.entries(s.payload as Record<string, unknown>)) if (!KNOWN.has(k) && v !== null) extra.add(k);
    }
    return { ...b, fields: [...b.fields, ...[...extra].sort().map((k): Field => [k, k])] };
  });

  const columns: ExportColumn[] = [
    ...IDENTITY,
    ...layout.filter((b) => b.window === "all").flatMap(blockColumns),
    ...PROGRAMS,
    ...layout.filter((b) => b.window !== "all").flatMap(blockColumns),
    ANOMALIES,
  ];

  const rows = input.companies.map((c) => {
    const snaps = byCompany.get(c.company_id) ?? [];
    const own = snaps.filter((s) => s.program_id === 0);
    const client = input.clientOf.get(c.company_id) ?? null;
    const programs = input.programs.filter((p) => p.company_id === c.company_id);
    // Les notes ne sont lues que par la collecte détaillée d'une entreprise reliée.
    const detailed = own.some((s) => s.source === "ratings");
    const current = own.filter((s) => s.source === "kpi" && s.window_key === "all").map((s) => s.snapshot_date).sort();
    const cells: Record<string, CsvCell> = {
      company_id: c.company_id,
      name: c.name,
      client: client?.name ?? null,
      status: companyStatus(c),
      as_of: current[current.length - 1] ?? "No recent figures",
      detail: detailed ? "Collected" : client ? "Incomplete (next collection on Monday)" : "Not collected (not linked to a client)",
    };
    const anomalies = new Map<string, string[]>();
    for (const b of layout) {
      const snap = own.find((s) => s.source === b.source && s.coaching_type === b.type && s.window_key === b.window);
      if (!snap) continue;
      const payload = snap.payload as RawKpiRow;
      if (b.window !== "all") cells[`${b.prefix}.period`] = `${snap.window_start} to ${snap.window_end}`;
      for (const [k] of b.fields) cells[`${b.prefix}.${k}`] = value(payload[k]);
      if (b.source !== "kpi") continue;
      const u = usageFromRaw(payload);
      // Comme à l'écran : un délai négatif n'est pas affiché, il est signalé.
      cells[`${b.prefix}.avg_days_to_first_session`] = u.avg_days_to_first;
      for (const a of u.anomalies) anomalies.set(a, [...(anomalies.get(a) ?? []), b.title]);
    }
    if (detailed) {
      cells["programs.count"] = programs.length;
      cells["programs.launched"] = programs.filter((p) => p.launched).length;
      cells["programs.archived"] = programs.filter((p) => p.is_archived).length;
      cells["programs.detail"] = programs.map((p) => programText(p, snaps)).join(" | ") || null;
    }
    cells.anomalies = [...anomalies].map(([a, where]) => `${a} (${where.join(", ")})`).join(" | ") || null;
    return { company_id: c.company_id, name: c.name, cells };
  });
  return { columns, rows };
}

function blockColumns(b: Block): ExportColumn[] {
  const isStatus = (k: string) => STATUS_FIELDS.some(([f]) => f === k);
  const cols = b.fields.map(([k, label]) => {
    const title = isStatus(k) && STATUS_TITLE[b.window] ? `Human - ${STATUS_TITLE[b.window]}` : b.title;
    return { key: `${b.prefix}.${k}`, label: `${title} - ${label}` };
  });
  return b.window === "all" ? cols : [{ key: `${b.prefix}.period`, label: `${b.title} - Period` }, ...cols];
}

async function loadClientOf(): Promise<Map<number, { id: string; name: string }>> {
  const links = await loadLinks();
  if (links.length === 0) return new Map();
  const { data, error } = await db.from("clients").select("id, company_name").in("id", [...new Set(links.map((l) => l.client_id))]);
  if (error) throw new Error(`clients read failed: ${error.message}`);
  const names = new Map(((data ?? []) as Array<{ id: string; company_name: string }>).map((c) => [c.id, c.company_name]));
  return new Map(links.map((l) => [l.company_id, { id: l.client_id, name: names.get(l.client_id) ?? "Unknown client" }]));
}

/**
 * Entreprises plateforme à proposer, par nom. `linkedOnly` (non-admins) :
 * seulement celles reliées à une fiche client.
 */
export async function listExportCompanies({ linkedOnly }: { linkedOnly: boolean }): Promise<ExportCompany[]> {
  const [companies, clientOf] = await Promise.all([loadCompanies(), loadClientOf()]);
  return companies
    .map((c) => ({
      company_id: c.company_id,
      name: c.name,
      human_users: c.human_users,
      ai_users: c.ai_users,
      linked_client: clientOf.get(c.company_id) ?? null,
      status: companyStatus(c),
    }))
    .filter((c) => !linkedOnly || c.linked_client)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Export des entreprises demandées, par nom. */
export async function loadPlatformExport(companyIds: number[]): Promise<PlatformExport> {
  const [companies, snapshots, programs, clientOf] = await Promise.all([
    loadCompanies(companyIds),
    loadLatestSnapshots(companyIds, parisToday()),
    loadPrograms(companyIds),
    loadClientOf(),
  ]);
  companies.sort((a, b) => a.name.localeCompare(b.name));
  return buildPlatformExport({ companies, snapshots, programs, clientOf });
}
