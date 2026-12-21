import type { Metadata } from "next";
import { potBody, potDisplay } from "../fonts/pot";

export const metadata: Metadata = {
  title: "The Coachello Pot",
  description: "Team pot: every €50k of 2026 revenue puts money in the pot",
};

export default function PotLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${potDisplay.variable} ${potBody.variable}`}>{children}</div>;
}
