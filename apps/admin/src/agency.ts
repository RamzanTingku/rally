import { useQuery } from "@tanstack/react-query";
import { api, type Agency } from "./api";
import { useSession } from "./session";

/** The agency the user is acting in: name, plan and base currency. */
export function useAgency() {
  const { session } = useSession();
  return useQuery({
    queryKey: ["agency", session?.tenantId],
    queryFn: () => api<Agency>("/tenant", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken && session.tenantId),
    staleTime: 5 * 60_000,
  });
}
