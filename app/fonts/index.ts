import localFont from "next/font/local";

// Polices servies depuis le dépôt, jamais depuis Google au build : le
// 2026-12-21, Google Fonts s'est mis à renvoyer à Netlify des URL que Turbopack
// ne sait pas lire ("next/font/google queries have exactly one entry"), et plus
// aucun déploiement ne passait, quel que soit le commit. Ne pas réintroduire
// next/font/google.
//
// Fichiers : originaux de github.com/google/fonts (licence SIL OFL, conservée
// dans les métadonnées de chaque fichier), réduits aux plages latin et
// latin-ext, axe de graisse variable gardé (DM Sans et Inter : taille optique
// figée à 14, celle que Google sert).

export const geist = localFont({ src: "./geist.woff2", weight: "100 900", display: "swap" });
export const spaceGrotesk = localFont({ src: "./space-grotesk.woff2", weight: "300 700", display: "swap", variable: "--font-chats" });
