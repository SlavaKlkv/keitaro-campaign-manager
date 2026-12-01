import type { CampaignTemplateItem, OperationLogItem } from "../types";
import { requestJson, rawFetch, triggerDownload } from "./http";

export interface LogsQueryFilters {
  limit?: number;
  offset?: number;
  operation?: string;
  /** Частичное совпадение по цифрам ID кампании/потока. */
  resourceId?: string;
  status?: string;
  actor?: string;
  search?: string;
}

function buildLogsSearchParams(filters: LogsQueryFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined)
    params.set("offset", String(filters.offset));
  if (filters.operation) params.set("operation", filters.operation);
  if (filters.resourceId) {
    params.set("resource_id", filters.resourceId);
  }
  if (filters.status) params.set("status", filters.status);
  if (filters.actor) params.set("actor", filters.actor);
  if (filters.search) params.set("search", filters.search);
  return params;
}

export const historyApi = {
  listLogs: async (
    filters: LogsQueryFilters = {},
  ): Promise<{ items: OperationLogItem[]; total: number }> => {
    const params = buildLogsSearchParams({ limit: 50, ...filters });
    const response = await rawFetch(`/api/v1/logs?${params.toString()}`);
    const totalHeader = response.headers.get("X-Total-Count");
    const items = (await response.json()) as OperationLogItem[];
    return {
      items,
      total: totalHeader !== null ? Number(totalHeader) : items.length,
    };
  },
  listLogActors: () => requestJson<string[]>("/api/v1/logs/actors"),
  listLogOperations: () => requestJson<string[]>("/api/v1/logs/operations"),
  exportLogs: (format: "csv" | "json", filters: LogsQueryFilters = {}) => {
    const params = buildLogsSearchParams(filters);
    params.set("format", format);
    return triggerDownload(
      `/api/v1/logs/export?${params.toString()}`,
      `operation-logs.${format}`,
    );
  },
  listTemplates: (kind?: "campaign" | "split") =>
    requestJson<CampaignTemplateItem[]>(
      kind ? `/api/v1/templates?kind=${kind}` : "/api/v1/templates",
    ),
  createTemplate: (payload: {
    name: string;
    kind: "campaign" | "split";
    payload: Record<string, unknown>;
  }) =>
    requestJson<CampaignTemplateItem>("/api/v1/templates", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteTemplate: (templateId: number) =>
    requestJson<{ deleted: boolean; id: number }>(
      `/api/v1/templates/${templateId}`,
      { method: "DELETE" },
    ),
};
