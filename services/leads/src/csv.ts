/** Small RFC 4180 CSV helpers for lead export and import (FR-3.17). */

/** Splits CSV text into rows of fields: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/**
 * One CSV line. Fields starting with = + - @ are prefixed with ' so spreadsheets don't run them as
 * formulas (CSV injection); a phone number like +8801712345678 is left as it is.
 */
export function csvLine(fields: (string | null | undefined)[]): string {
  return fields
    .map((f) => {
      let v = f ?? "";
      if (/^[=\-@\t\r]/.test(v) || /^\+(?!\d+$)/.test(v)) v = `'${v}`;
      return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    })
    .join(",");
}
