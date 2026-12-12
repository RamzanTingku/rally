import { z } from "zod";

type Schema = Record<string, unknown>;

/**
 * What one consumer reads from one provider's message. `reads` lists field paths such as
 * `total.amountMinor`; end a path with `?` when the consumer copes with the field being absent.
 */
export interface Expectation {
  consumer: string;
  provider: string;
  /** `booking.created.v1`, or a call name such as `money.payment-link`. */
  message: string;
  schema: z.ZodType;
  reads: string[];
}

/** Checks that the provider's current schema still has every field the consumer reads, as it reads it. */
export function unmetReads(e: Pick<Expectation, "schema" | "reads">): string[] {
  const root = z.toJSONSchema(e.schema) as Schema;
  const problems: string[] = [];
  for (const raw of e.reads) {
    const optional = raw.endsWith("?");
    const path = optional ? raw.slice(0, -1) : raw;
    let node: Schema | undefined = root;
    let required = true;
    for (const part of path.split(".")) {
      const props = node?.properties as Record<string, Schema> | undefined;
      if (!props || !(part in props)) {
        node = undefined;
        break;
      }
      required &&= ((node?.required as string[] | undefined) ?? []).includes(part);
      node = props[part];
    }
    if (!node) problems.push(`${path} is gone`);
    else if (!optional && !required) problems.push(`${path} is no longer always there`);
  }
  return problems;
}
