import type { ServiceDefinition } from "@rally/service-kit";
import { service as comms } from "@rally/comms";
import { service as events } from "@rally/events";
import { service as identity } from "@rally/identity";
import { service as leads } from "@rally/leads";
import { service as logistics } from "@rally/logistics";
import { service as marketing } from "@rally/marketing";
import { service as money } from "@rally/money";
import { service as realtime } from "@rally/realtime";
import { service as reports } from "@rally/reports";
import { service as sales } from "@rally/sales";
import { service as tenancy } from "@rally/tenancy";

export const ALL: ServiceDefinition[] = [
  identity,
  tenancy,
  leads,
  sales,
  events,
  logistics,
  money,
  comms,
  marketing,
  reports,
  realtime,
];

/** BUNDLE_SERVICES: `all` (the default) or a comma list such as `identity,sales,money`. */
export function pickServices(value: string | undefined, all: ServiceDefinition[] = ALL): ServiceDefinition[] {
  const v = (value ?? "all").trim();
  if (v === "all" || v === "") return all;
  const wanted = v.split(",").map((s) => s.trim());
  const unknown = wanted.filter((w) => !all.some((d) => d.name === w));
  if (unknown.length) throw new Error(`BUNDLE_SERVICES names unknown services: ${unknown.join(", ")}`);
  return all.filter((d) => wanted.includes(d.name));
}
