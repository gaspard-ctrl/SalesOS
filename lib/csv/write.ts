// Écriture d'un CSV (pur, sans I/O). Virgule, CRLF et BOM UTF-8 : les accents
// restent lisibles à l'ouverture dans Excel, Google Sheets et Numbers.

export type CsvCell = string | number | null | undefined;

function cell(v: CsvCell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  // Un texte qui commence par = + - @ serait exécuté comme une formule par le
  // tableur : l'apostrophe le garde en texte.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
