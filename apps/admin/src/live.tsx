import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { useI18n } from "./i18n";
import { useSession } from "./session";

const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL as string | undefined) ?? "";

/**
 * Listens for this agency's live events (TDD §8) and refreshes what they touch. A new enquiry also shows
 * a short notice. Polling stays on as a slow fallback, so a dropped socket only delays things.
 */
export function LiveUpdates() {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const token = session?.accessToken;
  const tenantId = session?.tenantId;

  useEffect(() => {
    if (!token || !tenantId) return;
    const socket = io(SOCKET_URL, { auth: { token }, transports: ["websocket"] });
    socket.on("lead.created", () => {
      void qc.invalidateQueries({ queryKey: ["leads"] });
      setNotice(t("live.newLead"));
    });
    return () => {
      socket.disconnect();
    };
  }, [token, tenantId, qc, t]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  return notice ? (
    <div
      role="status"
      style={{
        position: "fixed",
        right: 24,
        bottom: 24,
        background: "#1b1f24",
        color: "#fff",
        padding: "12px 16px",
        borderRadius: 10,
        boxShadow: "0 8px 24px rgba(0,0,0,.2)",
      }}
    >
      {notice}
    </div>
  ) : null;
}
