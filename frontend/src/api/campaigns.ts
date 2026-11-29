import type {
  CampaignCreatePayload,
  CampaignCreateResponse,
  CampaignHealthSummary,
  CampaignStateUpdateResponse,
  CampaignSummary,
  CampaignUpdatePayload,
} from "../types";
import { requestJson, conditionalHeaders } from "./http";

export const campaignsApi = {
  getCampaign: (campaignId: number) =>
    requestJson<CampaignSummary>(`/api/v1/campaigns/${campaignId}`),
  listCampaigns: (limit?: number, offset?: number) => {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set("limit", String(limit));
    if (offset !== undefined) params.set("offset", String(offset));
    const qs = params.toString();
    return requestJson<CampaignSummary[]>(
      qs ? `/api/v1/campaigns?${qs}` : "/api/v1/campaigns",
    );
  },
  deleteCampaign: (campaignId: number, revision?: string | null) =>
    requestJson<{ deleted: boolean; campaign_id: number }>(
      `/api/v1/campaigns/${campaignId}`,
      { method: "DELETE", headers: conditionalHeaders(revision) },
    ),
  createCampaign: (payload: CampaignCreatePayload) =>
    requestJson<CampaignCreateResponse>("/api/v1/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getCampaignsHealth: () =>
    requestJson<Record<string, CampaignHealthSummary>>(
      "/api/v1/campaigns/health",
    ),
  enableCampaign: (campaignId: number, revision?: string | null) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/v1/campaigns/${campaignId}/enable`,
      { method: "POST", headers: conditionalHeaders(revision) },
    ),
  disableCampaign: (campaignId: number, revision?: string | null) =>
    requestJson<CampaignStateUpdateResponse>(
      `/api/v1/campaigns/${campaignId}/disable`,
      { method: "POST", headers: conditionalHeaders(revision) },
    ),
  updateCampaign: (
    campaignId: number,
    payload: CampaignUpdatePayload,
    revision?: string | null,
  ) =>
    requestJson<CampaignSummary>(`/api/v1/campaigns/${campaignId}`, {
      method: "PUT",
      headers: conditionalHeaders(revision),
      body: JSON.stringify(payload),
    }),
};
