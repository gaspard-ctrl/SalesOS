import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { hubspotFetch } from "@/lib/hubspot";

// Logos des clients (vue Map de /clients) : un fichier par fiche dans le bucket
// Supabase Storage public "client-logos", nommé par l'id de la fiche. Aucune
// colonne en base : la présence du fichier suffit. Premier lot chargé et choisi
// à l'œil le 2026-12-21 ; les fiches suivantes passent par ensureClientLogo
// (import, puis enrichissement). Pour changer un logo : remplacer le fichier
// dans le bucket, il n'est jamais réécrit automatiquement.

const BUCKET = "client-logos";
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1_000_000;
// En dessous, une icône agrandie dans une bulle est floue.
const SHARP_PX = 64;
const MIN_PX = 32;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
// Immeuble gris que HubSpot sert quand il ne connaît pas le logo.
const HUBSPOT_PLACEHOLDER = "078d08556522e31b24b86cb80f047738ef09b06e6296a8d7db90f134dde7ebd9";

type Logo = { bytes: Buffer; contentType: string; width: number | null };

/** Id de fiche -> URL publique du logo. Vide si le stockage est illisible (initiales à l'écran). */
export async function loadClientLogos(): Promise<Map<string, string>> {
  const { data, error } = await db.storage.from(BUCKET).list("", { limit: 1000 });
  if (error) {
    console.warn("[clients/logos] list failed:", error.message);
    return new Map();
  }
  return new Map(
    (data ?? []).map((f) => {
      const { data: pub } = db.storage.from(BUCKET).getPublicUrl(f.name);
      // La version change avec le fichier : un logo remplacé n'est pas masqué par le cache.
      return [f.name, `${pub.publicUrl}?v=${f.updated_at ? Date.parse(f.updated_at) : 0}`];
    }),
  );
}

async function download(url: string): Promise<Logo | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!res.ok || !TYPES.includes(contentType)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    if (createHash("sha256").update(bytes).digest("hex") === HUBSPOT_PLACEHOLDER) return null;
    // Largeur lue dans l'en-tête PNG (format servi pour les favicons).
    const width = contentType === "image/png" && bytes.length > 24 ? bytes.readUInt32BE(16) : null;
    return { bytes, contentType, width };
  } catch {
    return null;
  }
}

/** Icône carrée du site (nette), sinon logo HubSpot, sinon petite icône ; null si rien d'exploitable. */
async function findLogo(domain: string | null, hubspotLogoUrl: string | null): Promise<Logo | null> {
  const host = domain?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] ?? "";
  const icon = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? await download(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=256`) : null;
  if (icon && (icon.width ?? 0) >= SHARP_PX) return icon;
  const hubspot = hubspotLogoUrl?.startsWith("https://") ? await download(hubspotLogoUrl) : null;
  if (hubspot && (hubspot.width === null || hubspot.width >= SHARP_PX)) return hubspot;
  return icon && (icon.width ?? 0) >= MIN_PX ? icon : null;
}

/** Récupère et stocke le logo d'une fiche qui n'en a pas. Ne lève jamais : un logo ne bloque pas un import. */
export async function ensureClientLogo(clientId: string): Promise<void> {
  try {
    const { data: existing } = await db.storage.from(BUCKET).list("", { search: clientId, limit: 1 });
    if (existing?.length) return;
    const { data: client } = await db.from("clients").select("hubspot_company_id").eq("id", clientId).maybeSingle();
    const companyId = (client as { hubspot_company_id: string | null } | null)?.hubspot_company_id;
    if (!companyId) return;
    const company = await hubspotFetch<{ properties: { domain?: string | null; hs_logo_url?: string | null } }>(
      `/crm/v3/objects/companies/${companyId}?properties=domain,hs_logo_url`,
    );
    const logo = await findLogo(company.properties.domain ?? null, company.properties.hs_logo_url ?? null);
    if (!logo) return;
    const { error } = await db.storage.from(BUCKET).upload(clientId, logo.bytes, { contentType: logo.contentType, cacheControl: "604800" });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn(`[clients/logos/${clientId}] logo skipped:`, e instanceof Error ? e.message : e);
  }
}
