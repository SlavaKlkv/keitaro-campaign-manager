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
  CampaignDiffAlignResponse,
  CampaignDiffResponse,
  CloneGeosResponse,
} from "../types";
import { requestJson, triggerDownload } from "./http";

export const bulkApi = {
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
  cloneCampaignToGeos: (
    campaignId: number,
    country_codes: string[],
    expected_versions?: Record<string, string>,
  ) =>
    requestJson<CloneGeosResponse>(
      `/api/v1/campaigns/${campaignId}/clone-geos`,
      {
        method: "POST",
        body: JSON.stringify({ country_codes, expected_versions }),
      },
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
      },
    ),
  applyBulkOfferReplace: (payload: {
    source_offer_id: number;
    target_offer_id: number | null;
    campaign_ids?: number[] | null;
    expected_versions?: Record<string, string>;
  }) =>
    requestJson<BulkOfferReplaceApplyResponse>(
      "/api/v1/campaigns/bulk-offer-replace/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  bulkUpdateCampaignState: (
    campaign_ids: number[],
    action: "enable" | "disable",
    expected_versions?: Record<string, string>,
  ) =>
    requestJson<BulkCampaignStateResponse>("/api/v1/campaigns/bulk-state", {
      method: "POST",
      body: JSON.stringify({ campaign_ids, action, expected_versions }),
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
      },
    ),
  applyBulkDomainSwap: (payload: {
    source_domain_id: number;
    target_domain_id: number;
    campaign_ids?: number[] | null;
    expected_versions?: Record<string, string>;
  }) =>
    requestJson<BulkDomainSwapApplyResponse>(
      "/api/v1/campaigns/bulk-domain-swap/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  previewBulkCleanup: (prefix: string) =>
    requestJson<BulkCampaignCleanupPreviewResponse>(
      "/api/v1/campaigns/bulk-cleanup/preview",
      {
        method: "POST",
        body: JSON.stringify({ prefix }),
      },
    ),
  applyBulkCleanup: (
    prefix: string,
    campaign_ids?: number[] | null,
    expected_versions?: Record<string, string>,
  ) =>
    requestJson<BulkCampaignCleanupApplyResponse>(
      "/api/v1/campaigns/bulk-cleanup/apply",
      {
        method: "POST",
        body: JSON.stringify({ prefix, campaign_ids, expected_versions }),
      },
    ),
  diffCampaigns: (
    reference_campaign_id: number,
    target_campaign_ids: number[],
  ) =>
    requestJson<CampaignDiffResponse>("/api/v1/campaigns/diff", {
      method: "POST",
      body: JSON.stringify({ reference_campaign_id, target_campaign_ids }),
    }),
  alignCampaigns: (
    reference_campaign_id: number,
    target_campaign_ids: number[],
    expected_versions?: Record<string, string>,
  ) =>
    requestJson<CampaignDiffAlignResponse>("/api/v1/campaigns/diff/align", {
      method: "POST",
      body: JSON.stringify({
        reference_campaign_id,
        target_campaign_ids,
        expected_versions,
      }),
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
      },
    ),
  applyBulkStreamUpdate: (payload: {
    campaign_ids: number[];
    redirect_url?: string | null;
    add_countries?: string[];
    remove_countries?: string[];
    expected_versions?: Record<string, string>;
  }) =>
    requestJson<BulkStreamUpdateApplyResponse>(
      "/api/v1/campaigns/bulk-stream-update/apply",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  exportCampaigns: (format: "json" | "csv", campaignIds?: number[]) => {
    const params = new URLSearchParams({ format });
    if (campaignIds && campaignIds.length > 0) {
      params.set("campaign_ids", campaignIds.join(","));
    }
    return triggerDownload(
      `/api/v1/campaigns/export?${params.toString()}`,
      `campaigns-backup.${format}`,
    );
  },
};
