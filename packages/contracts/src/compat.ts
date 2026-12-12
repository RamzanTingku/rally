/**
 * Compares two JSON Schemas of the same event version. Within a version the only change allowed is
 * adding optional properties, so every consumer of the old shape still understands the new one.
 */
type Json = Record<string, unknown>;

const keys = (o: unknown): string[] => (o && typeof o === "object" ? Object.keys(o as Json) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function breakingChanges(before: Json, after: Json, path = "data"): string[] {
  const problems: string[] = [];
  const bProps = (before.properties ?? {}) as Json;
  const aProps = (after.properties ?? {}) as Json;
  const bReq = new Set((before.required ?? []) as string[]);
  const aReq = new Set((after.required ?? []) as string[]);

  for (const k of keys(bProps)) {
    if (!(k in aProps)) {
      problems.push(`${path}.${k} was removed`);
      continue;
    }
    const b = bProps[k] as Json;
    const a = aProps[k] as Json;
    if (b.type === "object" && a.type === "object") problems.push(...breakingChanges(b, a, `${path}.${k}`));
    else if (!same(b, a)) problems.push(`${path}.${k} changed type`);
    if (bReq.has(k) && !aReq.has(k)) problems.push(`${path}.${k} is no longer required`);
  }
  for (const k of aReq) if (!bReq.has(k)) problems.push(`${path}.${k} is new and required`);
  return problems;
}
