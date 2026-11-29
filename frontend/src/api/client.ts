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
  CampaignCreatePayload,
  CampaignCreateResponse,
  CampaignHealthSummary,
  CampaignStateUpdateResponse,
  CampaignStreamsResponse,
  CampaignSummary,
  CampaignUpdatePayload,
  CloneGeosResponse,
  MetaResponse,
  OfferDetailResponse,
  OfferUsageResponse,
  OperationLogItem,
  StreamCreatePayload,
  StreamInfo,
  StreamOfferShareInput,
  StreamStateUpdateResponse,
  StreamUpdatePayload,
  UpdateStreamOffersResponse,
} from "../types";

/** Ошибка API с понятным текстом и HTTP-кодом. */
export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!response.ok) {
    let message = `Ошибка запроса (${response.status})`;
    try {
      const data = await response.json();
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
    throw new ApiError(message, response.status);
  }

  return response.json() as Promise<T>;
}

/** Клиент REST API собственного backend. */
export const api = {
  getHealth: () =>
    requestJson<{ status: string; database: string; demo_mode?: boolean }>(
      "/health"
    ),
  getMeta: (refresh = false) =>
    requestJson<MetaResponse>(refresh ? "/api/meta?refresh=true" : "/api/meta"),
  getOffer: (offerId: number) =>
    requestJson<OfferDetailResponse>(`/api/offers/${offerId}`),
  listCampaigns: (limit?: number, offset?: number) => {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set("limit", String(limit));
    if (offset !== undefined) params.set("offset", String(offset));
    const qs = params.toString();
    return requestJson<CampaignSummary[]>(
      qs ? `/api/campaigns?${qs}` : "/api/campaigns"
    );
  },
  deleteCampaign: (campaignId: number) =>
    requestJson<{ deleted: boolean; campaign_id: number }>(
      `/api/campaigns/${campaignId}`,
      { method: "DELETE" }
    ),
  createCampaign: (payload: CampaignCreatePayload) =>
    requestJson<CampaignCreateResponse>("/api/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getCampaignStreams: (campaignId: number) =>
    requestJson<CampaignStreamsResponse>(`/api/campaigns/${campaignId}/streams`),
  getCampaignsHealth: () =>
    requestJson<Record<string, CampaignHealthSummary>>("/api/campaigns/health"),
  updateStreamOffers: (
    campaignId: number,
    streamId: number,
    offers: StreamOfferShareInput[]
  ) =>
    requestJson<UpdateStreamOffersResponse>(
      `/api/campaigns/${campaignId}/streams/${streamId}/offers`,
      {
        method: "PUT",
        body: JSON.stringify({ offers }),
      }
    ),
  listLogs: (limit = 50, operation?: string, resourceId?: number) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (operation) params.set("operation", operation);
    if (resourceId !== undefined) params.set("resource_id", String(resourceId));
    return requestJson<OperationLogItem[]>(`/api/logs?${params.toString()}`);
  },
  bulkCreateCampaigns: (payload: {
    domain_id: number;
    group_id: number;
    traffic_source_id: number;
    items: BulkCampaignCreateItem[];
  }) =>
    requestJson<BulkCampaignCreateResponse>("/api/campaigns/bulk", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  cloneCampaignToGeos: (campaignId: number, country_codes: string[]) =>
    requestJson<CloneGeosResponse>(`/api/campaigns/${campaignId}/clone-geos`, {
      method: "POST",
      body: JSON.stringify({ country_codes }),
    }),
  previewBulkOfferReplace: (payload: {
    source_offer_id: number;
    target_offer_id: number | null;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkOfferReplacePreviewResponse>(
      "/api/campaigns/bulk-offer-replace/preview",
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
      "/api/campaigns/bulk-offer-replace/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  enableCampaign: (campaignId: number) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/campaigns/${campaignId}/enable`,
      { method: "POST" }
    ),
  disableCampaign: (campaignId: number) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/campaigns/${campaignId}/disable`,
      { method: "POST" }
    ),
  updateCampaign: (campaignId: number, payload: CampaignUpdatePayload) =>
    requestJson<CampaignSummary>(`/api/campaigns/${campaignId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  createStream: (campaignId: number, payload: StreamCreatePayload) =>
    requestJson<StreamInfo>(`/api/campaigns/${campaignId}/streams`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateStream: (
    campaignId: number,
    streamId: number,
    payload: StreamUpdatePayload
  ) =>
    requestJson<StreamInfo>(
      `/api/campaigns/${campaignId}/streams/${streamId}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),
  deleteStream: (campaignId: number, streamId: number) =>
    requestJson<{ deleted: boolean; campaign_id: number; stream_id: number }>(
      `/api/campaigns/${campaignId}/streams/${streamId}`,
      { method: "DELETE" }
    ),
  enableStream: (campaignId: number, streamId: number) =>
    requestJson<StreamStateUpdateResponse>(
      `/api/campaigns/${campaignId}/streams/${streamId}/enable`,
      { method: "POST" }
    ),
  disableStream: (campaignId: number, streamId: number) =>
    requestJson<StreamStateUpdateResponse>(
      `/api/campaigns/${campaignId}/streams/${streamId}/disable`,
      { method: "POST" }
    ),
  bulkUpdateCampaignState: (
    campaign_ids: number[],
    action: "enable" | "disable"
  ) =>
    requestJson<BulkCampaignStateResponse>("/api/campaigns/bulk-state", {
      method: "POST",
      body: JSON.stringify({ campaign_ids, action }),
    }),
  previewBulkDomainSwap: (payload: {
    source_domain_id: number;
    target_domain_id: number;
    campaign_ids?: number[] | null;
  }) =>
    requestJson<BulkDomainSwapPreviewResponse>(
      "/api/campaigns/bulk-domain-swap/preview",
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
      "/api/campaigns/bulk-domain-swap/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getOfferUsage: (offerId: number) =>
    requestJson<OfferUsageResponse>(`/api/campaigns/offers/${offerId}/usage`),
  previewBulkCleanup: (prefix: string) =>
    requestJson<BulkCampaignCleanupPreviewResponse>(
      "/api/campaigns/bulk-cleanup/preview",
      {
        method: "POST",
        body: JSON.stringify({ prefix }),
      }
    ),
  applyBulkCleanup: (prefix: string, campaign_ids?: number[] | null) =>
    requestJson<BulkCampaignCleanupApplyResponse>(
      "/api/campaigns/bulk-cleanup/apply",
      {
        method: "POST",
        body: JSON.stringify({ prefix, campaign_ids }),
      }
    ),
};
