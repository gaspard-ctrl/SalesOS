import localFont from "next/font/local";

// Polices de la page /pot seulement (module à part : next/font précharge les
// polices de tout module importé). Origine et règle : ./index.ts.
export const potDisplay = localFont({ src: "./dm-sans.woff2", weight: "100 1000", display: "swap", variable: "--pot-display" });
export const potBody = localFont({ src: "./inter.woff2", weight: "100 900", display: "swap", variable: "--pot-body" });
