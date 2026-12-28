"use client";

// En-tête de la section People (remplace la sidebar de CoachelloHQ) :
// onglets selon le rôle, retour vers le reste de l'app, compte Clerk.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { Sigle } from "./ui";

export function ReviewsHeader({ showTeam, teamLabel, showAdmin }: { showTeam: boolean; teamLabel: string; showAdmin: boolean }) {
  const pathname = usePathname() ?? "";
  // /people, /people/team, /people/admin..., /people/r/<review>, /people/<personne> (me = soi).
  const rest = pathname.replace(/^\/people\/?/, "");
  const first = rest.split("/")[0];
  const section =
    rest === "" || first === "me" ? "home" : first === "admin" ? "admin" : first === "r" ? null : "team";
  const tabs = [
    { key: "home", href: "/people", label: "My reviews", show: true },
    { key: "team", href: "/people/team", label: teamLabel, show: showTeam },
    { key: "admin", href: "/people/admin", label: "Admin", show: showAdmin },
  ].filter((t) => t.show);

  return (
    <header className="rv-header">
      <div className="rv-header-in">
        <Link href="/people" className="rv-brand" aria-label="People home">
          <Sigle size={26} />
          People
        </Link>
        <nav className="rv-nav" aria-label="People">
          {tabs.map((t) => (
            <Link key={t.key} href={t.href} aria-current={section === t.key ? "page" : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="rv-header-right">
          <Link href="/dashboard">CoachelloHQ ↗</Link>
          <UserButton appearance={{ elements: { avatarBox: "w-7 h-7" } }} />
        </div>
      </div>
    </header>
  );
}
