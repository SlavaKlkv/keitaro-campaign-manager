import type { OfferDiffEntry, SnapshotOfferEntry } from "./history";

export interface BulkStreamUpdateItem {
  campaign_id: number;
  campaign_name: string;
  stream_id: number;
  stream_name: string;
  schema_name?: string | null;
  old_redirect_url?: string | null;
  new_redirect_url?: string | null;
  old_countries: string[];
  new_countries: string[];
  status: string;
  error?: string | null;
}

export interface BulkStreamUpdatePreviewResponse {
  versions?: Record<string, string>;
  affected_streams: BulkStreamUpdateItem[];
}

export interface BulkStreamUpdateApplyResponse {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkStreamUpdateItem[];
}

export interface BulkCampaignCreateItem {
  name: string;
  country_code: string;
  offer_id: number;
  alias?: string | null;
}

export interface BulkCampaignResultItem {
  index: number;
  name: string;
  country_code: string;
  offer_id: number;
  status: string;
  campaign_id?: number | null;
  tracking_url?: string | null;
  keitaro_url?: string | null;
  error?: string | null;
}

export interface BulkCampaignCreateResponse {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkCampaignResultItem[];
}

export interface CloneGeoResultItem {
  country_code: string;
  status: string;
  campaign_id?: number | null;
  name?: string | null;
  tracking_url?: string | null;
  keitaro_url?: string | null;
  error?: string | null;
}

export interface CloneGeosResponse {
  source_campaign_id: number;
  total: number;
  succeeded: number;
  failed: number;
  results: CloneGeoResultItem[];
}

export interface BulkReplaceStreamPreview {
  campaign_id: number;
  campaign_name: string;
  stream_id: number;
  stream_name: string;
  before: SnapshotOfferEntry[];
  after: SnapshotOfferEntry[];
  diff: OfferDiffEntry[];
}

export interface BulkReplaceStreamSkipped {
  campaign_id: number;
  campaign_name: string;
  stream_id: number;
  stream_name: string;
  reason: string;
}

export interface BulkOfferReplacePreviewResponse {
  versions?: Record<string, string>;
  source_offer_id: number;
  target_offer_id: number | null;
  affected_streams: BulkReplaceStreamPreview[];
  skipped_streams: BulkReplaceStreamSkipped[];
}

export interface BulkOfferReplaceApplyResult {
  campaign_id: number;
  campaign_name: string;
  stream_id: number;
  stream_name: string;
  status: string;
  error?: string | null;
}

export interface BulkOfferReplaceApplyResponse {
  source_offer_id: number;
  target_offer_id: number | null;
  total_streams: number;
  succeeded: number;
  failed: number;
  results: BulkOfferReplaceApplyResult[];
  skipped_streams: BulkReplaceStreamSkipped[];
}

export interface BulkCampaignStateItem {
  campaign_id: number;
  campaign_name?: string | null;
  status: string;
  state?: string | null;
  error?: string | null;
}

export interface BulkCampaignStateResponse {
  action: "enable" | "disable";
  total: number;
  succeeded: number;
  failed: number;
  results: BulkCampaignStateItem[];
}

export interface BulkDomainSwapItem {
  campaign_id: number;
  campaign_name: string;
  old_domain_id?: number | null;
  old_domain_name?: string | null;
  new_domain_id: number;
  new_domain_name: string;
  status: string;
  error?: string | null;
}

export interface BulkDomainSwapPreviewResponse {
  versions?: Record<string, string>;
  source_domain_id: number;
  target_domain_id: number;
  target_domain_name: string;
  affected_campaigns: BulkDomainSwapItem[];
}

export interface BulkDomainSwapApplyResponse {
  source_domain_id: number;
  target_domain_id: number;
  target_domain_name: string;
  total: number;
  succeeded: number;
  failed: number;
  results: BulkDomainSwapItem[];
}

export interface BulkCampaignCleanupItem {
  campaign_id: number;
  campaign_name: string;
  state?: string | null;
  group?: string | null;
  status: string;
  error?: string | null;
}

export interface BulkCampaignCleanupPreviewResponse {
  versions?: Record<string, string>;
  prefix: string;
  matched_campaigns: BulkCampaignCleanupItem[];
}

export interface BulkCampaignCleanupApplyResponse {
  prefix: string;
  total: number;
  succeeded: number;
  failed: number;
  results: BulkCampaignCleanupItem[];
}
