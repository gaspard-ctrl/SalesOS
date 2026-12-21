import type { Metadata } from "next";
import { db } from "@/lib/db";

// Titre de l'onglet : "Client · <nom>", pour distinguer plusieurs fiches
// ouvertes. "absolute" retire le suffixe "· CoachelloHQ" du layout racine, qui
// prendrait la place du nom. La page est "use client" et ne peut pas exporter de
// metadata. Accès : même règle que GET /api/clients/[id] (tout utilisateur
// connecté, garanti par le middleware). Fiche introuvable : "Client".
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const { data } = await db.from("clients").select("company_name").eq("id", id).maybeSingle();
  const name = (data?.company_name as string | null | undefined)?.trim();
  return { title: name ? { absolute: `Client · ${name}` } : "Client" };
}

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return children;
}
