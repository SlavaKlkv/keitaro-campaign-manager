import type {
  BulkCampaignCleanupApplyResponse,
  BulkCampaignCleanupPreviewResponse,
  BulkCampaignCreateItem,
  BulkCampaignCreateResponse,
  BulkCampaignStateResponse,
  BulkDomainSwapApplyResponse,
  BulkDomainSwapPreviewResponse,
  BulkOfferReplaceApplyResponse,
  BulkOfferReplacePreviewResponse,
  BulkStreamUpdateApplyResponse,
  BulkStreamUpdatePreviewResponse,
  CampaignCreatePayload,
  CampaignCreateResponse,
  CampaignDiffAlignResponse,
  CampaignDiffResponse,
  CampaignHealthSummary,
  CampaignStateUpdateResponse,
  CampaignStreamsResponse,
  CampaignSummary,
  CampaignTemplateItem,
  CampaignUpdatePayload,
  CloneGeosResponse,
  HealthNotifyResponse,
  KeitaroProfileInfo,
  MetaResponse,
  OfferDetailResponse,
  OfferUsageResponse,
  OperationLogItem,
  StreamCreatePayload,
  StreamInfo,
  StreamOfferShareInput,
  StreamReorderResponse,
  StreamStateUpdateResponse,
  StreamUpdatePayload,
  UpdateStreamOffersResponse,
} from "../types";

/** Ошибка API с понятным текстом, HTTP-кодом, машинным кодом и requestId. */
export class ApiError extends Error {
  status: number;
  code?: string;
  requestId?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
    requestId?: string
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

const ACTOR_STORAGE_KEY = "kt_studio_actor";
const AUTH_STORAGE_KEY = "kt_studio_basic_auth";
const PROFILE_STORAGE_KEY = "kt_studio_profile";

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getStoredProfile(): string {
  try {
    return window.localStorage.getItem(PROFILE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredProfile(profileId: string): void {
  try {
    if (profileId.trim()) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, profileId.trim());
    } else {
      window.localStorage.removeItem(PROFILE_STORAGE_KEY);
    }
  } catch {
    /* ignore storage error */
  }
}

export function getStoredActor(): string {
  try {
    return window.localStorage.getItem(ACTOR_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredActor(actor: string): void {
  try {
    if (actor.trim()) {
      window.localStorage.setItem(ACTOR_STORAGE_KEY, actor.trim());
    } else {
      window.localStorage.removeItem(ACTOR_STORAGE_KEY);
    }
  } catch {
    /* ignore storage error */
  }
}

export function setBasicAuthCredentials(
  username: string,
  password: string
): void {
  try {
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    const token = btoa(binary);
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, token);
  } catch {
    /* ignore storage error */
  }
}

export function clearBasicAuthCredentials(): void {
  try {
    window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* ignore storage error */
  }
}

function buildRuntimeHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const actor = getStoredActor();
  if (actor) {
    headers["X-Actor"] = actor;
  }
  const profileId = getStoredProfile();
  if (profileId) {
    headers["X-Keitaro-Profile"] = profileId;
  }
  try {
    const authToken = window.sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (authToken) {
      headers.Authorization = `Basic ${authToken}`;
    }
  } catch {
    /* ignore */
  }
  return headers;
}

async function rawFetch(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...buildRuntimeHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 401) {
    unauthorizedHandler?.();
  }

  if (!response.ok) {
    let message = `Ошибка запроса (${response.status})`;
    let code: string | undefined;
    let requestId: string | undefined =
      response.headers?.get("X-Request-ID") ?? undefined;
    try {
      const data = await response.json();
      if (typeof data?.code === "string") {
        code = data.code;
      }
      if (typeof data?.request_id === "string") {
        requestId = data.request_id;
      }
      if (typeof data?.detail === "string") {
        message = data.detail;
      } else if (Array.isArray(data?.detail)) {
        message = data.detail
          .map((item: { msg?: string }) => item.msg || JSON.stringify(item))
          .join("; ");
      } else if (data?.detail && typeof data.detail === "object") {
        message = data.detail.message || JSON.stringify(data.detail);
      }
    } catch {
      /* Оставляем сообщение по умолчанию */
    }
    throw new ApiError(message, response.status, code, requestId);
  }

  return response;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await rawFetch(url, init);
  return response.json() as Promise<T>;
}

export interface LogsQueryFilters {
  limit?: number;
  offset?: number;
  operation?: string;
  resourceId?: number;
  status?: string;
  actor?: string;
  search?: string;
}

function buildLogsSearchParams(filters: LogsQueryFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined) params.set("offset", String(filters.offset));
  if (filters.operation) params.set("operation", filters.operation);
  if (filters.resourceId !== undefined) {
    params.set("resource_id", String(filters.resourceId));
  }
  if (filters.status) params.set("status", filters.status);
  if (filters.actor) params.set("actor", filters.actor);
  if (filters.search) params.set("search", filters.search);
  return params;
}

export async function triggerDownload(
  url: string,
  filename: string
): Promise<void> {
  const response = await rawFetch(url, { method: "GET" });
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export type HealthResponse = {
  status: string;
  database: string;
  demo_mode?: boolean;
};

/** Читает /health; 503 degraded с телом ответа не считается сетевой ошибкой. */
async function fetchHealth(): Promise<HealthResponse> {
  let response: Response;
  try {
    response = await fetch("/health", {
      headers: {
        "Content-Type": "application/json",
        ...buildRuntimeHeaders(),
      },
    });
  } catch {
    throw new ApiError("API недоступен", 0);
  }

  if (response.status === 401) {
    unauthorizedHandler?.();
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  const health =
    payload &&
    typeof payload === "object" &&
    typeof (payload as HealthResponse).status === "string" &&
    typeof (payload as HealthResponse).database === "string"
      ? (payload as HealthResponse)
      : null;

  if (health && (response.ok || response.status === 503)) {
    return health;
  }

  let message = `Ошибка запроса (${response.status})`;
  let code: string | undefined;
  let requestId: string | undefined =
    response.headers?.get("X-Request-ID") ?? undefined;
  if (payload && typeof payload === "object") {
    const data = payload as {
      code?: string;
      request_id?: string;
      detail?: unknown;
    };
    if (typeof data.code === "string") code = data.code;
    if (typeof data.request_id === "string") requestId = data.request_id;
    if (typeof data.detail === "string") {
      message = data.detail;
    } else if (Array.isArray(data.detail)) {
      message = data.detail
        .map((item: { msg?: string }) => item.msg || JSON.stringify(item))
        .join("; ");
    } else if (data.detail && typeof data.detail === "object") {
      const detailObj = data.detail as { message?: string };
      message = detailObj.message || JSON.stringify(data.detail);
    }
  }
  throw new ApiError(message, response.status, code, requestId);
}

/** Клиент REST API собственного backend. */
export const api = {
  getHealth: () => fetchHealth(),
  getMeta: (refresh = false) =>
    requestJson<MetaResponse>(
      refresh ? "/api/v1/meta?refresh=true" : "/api/v1/meta"
    ),
  getOffer: (offerId: number) =>
    requestJson<OfferDetailResponse>(`/api/v1/offers/${offerId}`),
  listCampaigns: (limit?: number, offset?: number) => {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set("limit", String(limit));
    if (offset !== undefined) params.set("offset", String(offset));
    const qs = params.toString();
    return requestJson<CampaignSummary[]>(
      qs ? `/api/v1/campaigns?${qs}` : "/api/v1/campaigns"
    );
  },
  deleteCampaign: (campaignId: number) =>
    requestJson<{ deleted: boolean; campaign_id: number }>(
      `/api/v1/campaigns/${campaignId}`,
      { method: "DELETE" }
    ),
  createCampaign: (payload: CampaignCreatePayload) =>
    requestJson<CampaignCreateResponse>("/api/v1/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getCampaignStreams: (campaignId: number) =>
    requestJson<CampaignStreamsResponse>(
      `/api/v1/campaigns/${campaignId}/streams`
    ),
  getCampaignsHealth: () =>
    requestJson<Record<string, CampaignHealthSummary>>(
      "/api/v1/campaigns/health"
    ),
  updateStreamOffers: (
    campaignId: number,
    streamId: number,
    offers: StreamOfferShareInput[]
  ) =>
    requestJson<UpdateStreamOffersResponse>(
      `/api/v1/campaigns/${campaignId}/streams/${streamId}/offers`,
      {
        method: "PUT",
        body: JSON.stringify({ offers }),
      }
    ),
  listLogs: async (
    filters: LogsQueryFilters = {}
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
  exportLogs: (format: "csv" | "json", filters: LogsQueryFilters = {}) => {
    const params = buildLogsSearchParams(filters);
    params.set("format", format);
    return triggerDownload(
      `/api/v1/logs/export?${params.toString()}`,
      `operation-logs.${format}`
    );
  },
  bulkCreateCampaigns: (payload: {
    domain_id: number;
    group_id: number;
    traffic_source_id: number;
    items: BulkCampaignCreateItem[];
  }) =>
    requestJson<BulkCampaignCreateResponse>("/api/v1/campaigns/bulk", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  cloneCampaignToGeos: (campaignId: number, country_codes: string[]) =>
    requestJson<CloneGeosResponse>(
      `/api/v1/campaigns/${campaignId}/clone-geos`,
      {
        method: "POST",
        body: JSON.stringify({ country_codes }),
      }
    ),
  previewBulkOfferReplace: (payload: {
    source_offer_id: number;
    target_offer_id: number | null;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkOfferReplacePreviewResponse>(
      "/api/v1/campaigns/bulk-offer-replace/preview",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  applyBulkOfferReplace: (payload: {
    source_offer_id: number;
    target_offer_id: number | null;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkOfferReplaceApplyResponse>(
      "/api/v1/campaigns/bulk-offer-replace/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  enableCampaign: (campaignId: number) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/v1/campaigns/${campaignId}/enable`,
      { method: "POST" }
    ),
  disableCampaign: (campaignId: number) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/v1/campaigns/${campaignId}/disable`,
      { method: "POST" }
    ),
  updateCampaign: (campaignId: number, payload: CampaignUpdatePayload) =>
    requestJson<CampaignSummary>(`/api/v1/campaigns/${campaignId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  createStream: (campaignId: number, payload: StreamCreatePayload) =>
    requestJson<StreamInfo>("/api/v1/streams", {
      method: "POST",
      body: JSON.stringify({ ...payload, campaign_id: campaignId }),
    }),
  updateStream: (streamId: number, payload: StreamUpdatePayload) =>
    requestJson<StreamInfo>(`/api/v1/streams/${streamId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteStream: (streamId: number) =>
    requestJson<{ deleted: boolean; campaign_id: number; stream_id: number }>(
      `/api/v1/streams/${streamId}`,
      { method: "DELETE" }
    ),
  enableStream: (streamId: number) =>
    requestJson<StreamStateUpdateResponse>(`/api/v1/streams/${streamId}/enable`, {
      method: "POST",
    }),
  disableStream: (streamId: number) =>
    requestJson<StreamStateUpdateResponse>(
      `/api/v1/streams/${streamId}/disable`,
      {
        method: "POST",
      }
    ),
  bulkUpdateCampaignState: (
    campaign_ids: number[],
    action: "enable" | "disable"
  ) =>
    requestJson<BulkCampaignStateResponse>("/api/v1/campaigns/bulk-state", {
      method: "POST",
      body: JSON.stringify({ campaign_ids, action }),
    }),
  previewBulkDomainSwap: (payload: {
    source_domain_id: number;
    target_domain_id: number;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkDomainSwapPreviewResponse>(
      "/api/v1/campaigns/bulk-domain-swap/preview",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  applyBulkDomainSwap: (payload: {
    source_domain_id: number;
    target_domain_id: number;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkDomainSwapApplyResponse>(
      "/api/v1/campaigns/bulk-domain-swap/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getOfferUsage: (offerId: number) =>
    requestJson<OfferUsageResponse>(`/api/v1/offers/${offerId}/usage`),
  previewBulkCleanup: (prefix: string) =>
    requestJson<BulkCampaignCleanupPreviewResponse>(
      "/api/v1/campaigns/bulk-cleanup/preview",
      {
        method: "POST",
        body: JSON.stringify({ prefix }),
      }
    ),
  applyBulkCleanup: (prefix: string, campaign_ids?: number[] | null) =>
    requestJson<BulkCampaignCleanupApplyResponse>(
      "/api/v1/campaigns/bulk-cleanup/apply",
      {
        method: "POST",
        body: JSON.stringify({ prefix, campaign_ids }),
      }
    ),
  listTemplates: (kind?: "campaign" | "split") =>
    requestJson<CampaignTemplateItem[]>(
      kind ? `/api/v1/templates?kind=${kind}` : "/api/v1/templates"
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
      { method: "DELETE" }
    ),
  reorderStreams: (campaignId: number, stream_ids: number[]) =>
    requestJson<StreamReorderResponse>(
      `/api/v1/campaigns/${campaignId}/streams/reorder`,
      {
        method: "PUT",
        body: JSON.stringify({ stream_ids }),
      }
    ),
  diffCampaigns: (reference_campaign_id: number, target_campaign_ids: number[]) =>
    requestJson<CampaignDiffResponse>("/api/v1/campaigns/diff", {
      method: "POST",
      body: JSON.stringify({ reference_campaign_id, target_campaign_ids }),
    }),
  alignCampaigns: (reference_campaign_id: number, target_campaign_ids: number[]) =>
    requestJson<CampaignDiffAlignResponse>("/api/v1/campaigns/diff/align", {
      method: "POST",
      body: JSON.stringify({ reference_campaign_id, target_campaign_ids }),
    }),
  previewBulkStreamUpdate: (payload: {
    campaign_ids: number[];
    redirect_url?: string | null;
    add_countries?: string[];
    remove_countries?: string[];
  }) =>
    requestJson<BulkStreamUpdatePreviewResponse>(
      "/api/v1/campaigns/bulk-stream-update/preview",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  applyBulkStreamUpdate: (payload: {
    campaign_ids: number[];
    redirect_url?: string | null;
    add_countries?: string[];
    remove_countries?: string[];
  }) =>
    requestJson<BulkStreamUpdateApplyResponse>(
      "/api/v1/campaigns/bulk-stream-update/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  exportCampaigns: (format: "json" | "csv", campaignIds?: number[]) => {
    const params = new URLSearchParams({ format });
    if (campaignIds && campaignIds.length > 0) {
      params.set("campaign_ids", campaignIds.join(","));
    }
    return triggerDownload(
      `/api/v1/campaigns/export?${params.toString()}`,
      `campaigns-backup.${format}`
    );
  },
  listProfiles: () =>
    requestJson<KeitaroProfileInfo[]>("/api/v1/meta/profiles"),
  notifyHealth: () =>
    requestJson<HealthNotifyResponse>("/api/v1/campaigns/health/notify", {
      method: "POST",
    }),
};
