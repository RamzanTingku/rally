import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, download } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input } from "./ui";

const STAGES = ["new", "contacted", "qualified", "quoted", "won", "lost"] as const;
type Team = { members: { userId: string; name: string }[] };

/**
 * FR-3.17: one action on every chosen enquiry: move to a stage, assign to a team member, add or remove a tag.
 * Shown above the inbox list while at least one enquiry is ticked.
 */
export function BulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: () => api<Team>("/team", { token }), enabled: Boolean(token) });
  const [stage, setStage] = useState("");
  const [reason, setReason] = useState("");
  const [assignee, setAssignee] = useState("");
  const [tag, setTag] = useState("");
  const run = useMutation({
    mutationFn: (body: object) => api<{ changed: number }>("/leads/bulk", { token, body: { ids, ...body } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["leads"] });
      onDone();
    },
  });
  const bar = { ...btn, height: 34, padding: "0 10px" };
  return (
    <section
      aria-label={t("bulk.title")}
      className="r-card"
      style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: 10, marginBottom: 12 }}
    >
      <b>{t("bulk.chosen").replace("{n}", String(ids.length))}</b>
      <select aria-label={t("bulk.stage")} value={stage} onChange={(e) => setStage(e.target.value)} style={bar}>
        <option value="">{t("bulk.stage")}</option>
        {STAGES.map((s) => (
          <option key={s} value={s}>
            {t(`stage.${s}` as MessageKey)}
          </option>
        ))}
      </select>
      {stage === "lost" && (
        <input
          aria-label={t("bulk.reason")}
          placeholder={t("bulk.reason")}
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          style={{ ...input, height: 34 }}
        />
      )}
      <button
        type="button"
        style={bar}
        disabled={!stage || (stage === "lost" && !reason.trim()) || run.isPending}
        onClick={() => run.mutate({ action: "stage", stage, ...(stage === "lost" ? { lostReason: reason } : {}) })}
      >
        {t("bulk.move")}
      </button>
      <select aria-label={t("bulk.assign")} value={assignee} onChange={(e) => setAssignee(e.target.value)} style={bar}>
        <option value="">{t("bulk.assign")}</option>
        {team.data?.members.map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.name}
          </option>
        ))}
        <option value="none">{t("bulk.unassign")}</option>
      </select>
      <button
        type="button"
        style={bar}
        disabled={!assignee || run.isPending}
        onClick={() => run.mutate({ action: "assign", userId: assignee === "none" ? null : assignee })}
      >
        {t("bulk.assignGo")}
      </button>
      <input
        aria-label={t("bulk.tag")}
        placeholder={t("bulk.tag")}
        value={tag}
        maxLength={40}
        onChange={(e) => setTag(e.target.value)}
        style={{ ...input, height: 34, width: 120 }}
      />
      <button
        type="button"
        style={bar}
        disabled={!tag.trim() || run.isPending}
        onClick={() => run.mutate({ action: "tag", tag })}
      >
        {t("bulk.addTag")}
      </button>
      <button
        type="button"
        style={bar}
        disabled={!tag.trim() || run.isPending}
        onClick={() => run.mutate({ action: "untag", tag })}
      >
        {t("bulk.removeTag")}
      </button>
      <button type="button" style={bar} onClick={onDone}>
        {t("bulk.clear")}
      </button>
      {run.isError && (
        <span role="alert" style={{ color: "#b3261e" }}>
          {run.error.message}
        </span>
      )}
    </section>
  );
}

/** FR-3.17: export the list as CSV, or import enquiries from a CSV file; failed rows are listed. */
export function ImportExport({ query }: { query: string }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const [result, setResult] = useState<{ imported: number; failed: { row: number; message: string }[] } | null>(null);
  const importCsv = useMutation({
    mutationFn: (csv: string) =>
      api<{ imported: number; failed: { row: number; message: string }[] }>("/leads/import", { token, body: { csv } }),
    onSuccess: (r) => {
      setResult(r);
      if (r.imported) void qc.invalidateQueries({ queryKey: ["leads"] });
    },
  });
  const exportCsv = useMutation({
    mutationFn: () => download(`/leads/export.csv${query ? `?${query}` : ""}`, token, "enquiries.csv"),
  });
  const small = { ...btn, height: 34, padding: "0 10px" };
  return (
    <div style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" style={small} onClick={() => exportCsv.mutate()} disabled={exportCsv.isPending}>
        {t("bulk.export")}
      </button>
      <label style={{ ...small, display: "inline-flex", alignItems: "center", cursor: "pointer" }}>
        {t("bulk.import")}
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label={t("bulk.importFile")}
          style={{ display: "none" }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) importCsv.mutate(await file.text());
          }}
        />
      </label>
      {importCsv.isError && (
        <span role="alert" style={{ color: "#b3261e" }}>
          {importCsv.error.message}
        </span>
      )}
      {result && result.failed.length === 0 && (
        <span role="status">{t("bulk.imported").replace("{n}", String(result.imported))}</span>
      )}
      {result && result.failed.length > 0 && (
        <div role="alert" style={{ flexBasis: "100%", color: "#7a3b00" }}>
          {t("bulk.importFailed")}
          <ul style={{ margin: "4px 0 0" }}>
            {result.failed.slice(0, 20).map((f) => (
              <li key={f.row}>{t("bulk.row").replace("{row}", String(f.row)).replace("{message}", f.message)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
