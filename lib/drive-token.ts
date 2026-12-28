// ────────────────────────────────────────────────────────────────────────
// Jeton Google Drive partagé par toute l'app : classeur revenue (pot, AE
// Activity, outils revenue) et recherche Drive de CoachelloAI.
//
// Source : la connexion Google (Settings > Gmail) du compte DRIVE_ACCOUNT_EMAIL,
// qui inclut drive.readonly. Si Google révoque l'accès, reconnecter Gmail dans
// Settings avec ce compte suffit : ni variable Netlify à changer, ni redéploiement.
// GOOGLE_DRIVE_REFRESH_TOKEN ne sert plus que de secours.
// ────────────────────────────────────────────────────────────────────────

import { db } from "./db";
import { getGmailAccessToken } from "./gmail";

export const DRIVE_ACCOUNT_EMAIL = process.env.DRIVE_ACCOUNT_EMAIL || "arthur@coachello.io";

let envToken: { value: string; expiresAt: number } | null = null;

async function tokenFromConnection(): Promise<string> {
  const { data, error } = await db.from("users").select("id").eq("email", DRIVE_ACCOUNT_EMAIL).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`compte ${DRIVE_ACCOUNT_EMAIL} introuvable`);
  return getGmailAccessToken(data.id as string);
}

async function tokenFromEnv(): Promise<string> {
  if (envToken && Date.now() < envToken.expiresAt) return envToken.value;
  const refreshToken = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  if (!refreshToken) throw new Error("GOOGLE_DRIVE_REFRESH_TOKEN manquant");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`refresh ${res.status}: ${body.slice(0, 120)}`);
  }
  const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in?: number };
  envToken = { value: access_token, expiresAt: Date.now() + ((expires_in ?? 3600) - 60) * 1000 };
  return access_token;
}

export async function getDriveAccessToken(): Promise<string> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  try {
    return await tokenFromConnection();
  } catch (connectionError) {
    try {
      return await tokenFromEnv();
    } catch (envError) {
      const detail = `connexion Google : ${message(connectionError)} ; secours : ${message(envError)}`;
      console.error("[drive-token]", detail);
      throw new Error(`Accès Google Drive refusé, reconnecter Gmail dans Settings avec ${DRIVE_ACCOUNT_EMAIL} (${detail})`);
    }
  }
}

/** Vrai test d'accès à l'API Drive, pour la page Settings. */
export async function isDriveConnected(): Promise<boolean> {
  try {
    const token = await getDriveAccessToken();
    const res = await fetch("https://www.googleapis.com/drive/v3/about?fields=kind", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}
