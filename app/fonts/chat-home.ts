import localFont from "next/font/local";

// Polices de l'accueil de CoachelloAI seulement. Origine et règle : ./index.ts.
export const serif = localFont({ src: "./instrument-serif.woff2", weight: "400", display: "swap", adjustFontFallback: "Times New Roman" });
export const grotesk = localFont({ src: "./schibsted-grotesk.woff2", weight: "400 900", display: "swap" });
