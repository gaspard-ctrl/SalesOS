// Briques visuelles partagées des pages /people (sans état, utilisables côté
// serveur et client). Styles : bloc "People" de app/globals.css (préfixe rv-).

import Link from "next/link";
import { Banner } from "@/components/ui/banner";
import { isStarStatus, objectiveStatusText, STATUS_TONE, type Tone } from "@/lib/reviews/templates";
import type { ReviewStatus } from "@/lib/reviews/types";

/** Sigle Coachello (rose, deux barres). */
export function Sigle({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="9" fill="#F00050" />
      <path fill="#fff" d="M20 13.7h15.5a1.5 1.5 0 0 1 1.5 1.5V41.8a8.25 8.25 0 0 1 0 16.5V84.7a1.5 1.5 0 0 1-1.5 1.5H20a1.5 1.5 0 0 1-1.5-1.5V15.2A1.5 1.5 0 0 1 20 13.7Z" />
      <path fill="#fff" d="M80 13.7H64.5A1.5 1.5 0 0 0 63 15.2V41.8a8.25 8.25 0 0 0 0 16.5V84.7a1.5 1.5 0 0 0 1.5 1.5H80a1.5 1.5 0 0 0 1.5-1.5V15.2A1.5 1.5 0 0 0 80 13.7Z" />
    </svg>
  );
}

export function Chip({ label, tone }: { label: string; tone: Tone }) {
  return <span className={`rv-chip ${tone}`}>{label}</span>;
}

const STAR_GOLD = "#F5B301";
const STAR_PREVIEW = "#FCE6A4";

/**
 * Une étoile : blanche à contour gris, dorée une fois choisie (dorée pâle au
 * survol, avant le clic). Couleurs posées sur le SVG, pour qu'aucune règle CSS
 * globale ne les noircisse.
 */
export function StarIcon({ filled, preview = false, size = 16 }: { filled: boolean; preview?: boolean; size?: number }) {
  const fill = filled ? STAR_GOLD : preview ? STAR_PREVIEW : "#ffffff";
  const stroke = filled ? STAR_GOLD : preview ? "#E8C24A" : "#c9c9d2";
  return (
    <svg className="rv-star" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"
        style={{ fill, stroke, strokeWidth: 1.6, strokeLinejoin: "round" }}
      />
    </svg>
  );
}

/** Note de 1 à 5 étoiles, en lecture (la saisie est dans le formulaire d'une review). */
export function Stars({ value, size = 16, label }: { value: number; size?: number; label?: string }) {
  return (
    <span className="rv-stars" role="img" aria-label={`${label ? `${label}: ` : ""}${value} out of 5`} title={`${value}/5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <StarIcon key={n} filled={n <= value} size={size} />
      ))}
    </span>
  );
}

/** Statut d'un objectif : libellé du check-in (On track, At risk...) ou note du bilan en étoiles. */
export function ObjectiveChip({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="rv-muted">Not given</span>;
  if (isStarStatus(status)) return <Stars value={Number(status)} size={14} />;
  return <Chip label={status} tone={STATUS_TONE[status] ?? "neutral"} />;
}

/**
 * Statut d'un objectif donné par chacun. Même avis : un seul chip ; avis
 * différents : les deux, avec le prénom. Jamais fusionnés en un « statut convenu ».
 */
export function StatusPair({ self, manager, selfName, managerName }: { self: string | null; manager: string | null; selfName: string; managerName: string }) {
  if (!self && !manager) return <span className="rv-muted">Not given</span>;
  if (!self || !manager || self === manager) {
    const s = (manager ?? self)!;
    const who = self && manager ? `${selfName} and ${managerName}` : self ? selfName : managerName;
    return (
      <span title={`${who}: ${objectiveStatusText(s)}`}>
        <ObjectiveChip status={s} />
      </span>
    );
  }
  return (
    <span style={{ display: "inline-grid", gap: 4, justifyItems: "start" }} title={`${selfName}: ${objectiveStatusText(self)} · ${managerName}: ${objectiveStatusText(manager)}`}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span className="rv-small" style={{ margin: 0 }}>
          {selfName}
        </span>
        <ObjectiveChip status={self} />
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span className="rv-small" style={{ margin: 0 }}>
          {managerName}
        </span>
        <ObjectiveChip status={manager} />
      </span>
    </span>
  );
}

export function PageHead({
  crumbs,
  title,
  subtitle,
  right,
}: {
  crumbs?: { href: string; label: string }[];
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="rv-head">
      <div style={{ minWidth: 0 }}>
        {crumbs?.length ? (
          <nav className="rv-crumb" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <span key={c.href + i}>
                <Link href={c.href}>{c.label}</Link>
                {" / "}
              </span>
            ))}
          </nav>
        ) : null}
        <h1 className="rv-title">{title}</h1>
        {subtitle ? <p className="rv-sub">{subtitle}</p> : null}
      </div>
      {right ? <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>{right}</div> : null}
    </div>
  );
}

/** Étapes d'une review : Assessments, 1:1, Completed. */
export function Steps({ status }: { status: ReviewStatus }) {
  const at = status === "ready" ? 1 : status === "completed" || status === "acknowledged" ? 2 : 0;
  const done = status === "completed" || status === "acknowledged";
  const labels = ["Assessments", "1:1", "Completed"];
  return (
    <div className="rv-steps" aria-label="Review progress">
      {labels.map((label, i) => (
        <span key={label} style={{ display: "contents" }}>
          {i > 0 ? <i aria-hidden="true" /> : null}
          <span className={i < at || done ? "done" : i === at ? "current" : ""}>{label}</span>
        </span>
      ))}
    </div>
  );
}

/** Migration pas appliquée, ou autre erreur de configuration : message explicite, jamais une page vide. */
export function SetupNotice({ message }: { message: string }) {
  return (
    <Banner tone="err" title="People is not set up yet">
      {message}
    </Banner>
  );
}

export function NoAccess({ message }: { message: string }) {
  return (
    <div className="rv-card">
      <p style={{ margin: 0 }}>{message}</p>
      <p className="rv-small" style={{ marginTop: 8 }}>
        <Link href="/people">Back to my reviews</Link>
      </p>
    </div>
  );
}
