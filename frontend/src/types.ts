/** Типы данных API для создания кампаний, редактора и журнала операций. */

export interface DomainItem {
  id: number;
  name: string;
  status?: string | null;
  is_ssl?: boolean | null;
  state?: string | null;
}

export interface GroupItem {
  id: number;
  name: string;
  type?: string | null;
}

export interface TrafficSourceItem {
  id: number;
  name: string;
  template_name?: string | null;
  state?: string | null;
}

export interface OfferItem {
  id: number;
  name: string;
  group_id?: number | null;
  group?: string | null;
  state?: string | null;
  country: string[];
}

export interface OfferDetailResponse {
  id: number;
  name: string;
  group_id?: number | null;
  group?: string | null;
  state?: string | null;
  country: string[];
  offer_type?: string | null;
  action_type?: string | null;
  action_payload?: string | null;
  affiliate_network_id?: number | null;
  payout_value?: number | null;
  payout_currency?: string | null;
  payout_type?: string | null;
  notes?: string | null;
}

export interface MetaResponse {
  domains: DomainItem[];
  groups: GroupItem[];
  traffic_sources: TrafficSourceItem[];
  offers: OfferItem[];
  keitaro_base_url: string;
  defaults: {
    domain_id: number | null;
    group_id: number | null;
    traffic_source_id: number | null;
  };
  campaign_name_prefix?: string;
  demo_mode?: boolean;
  cached?: boolean;
  cached_at?: string | null;
}

export interface CampaignSummary {
  id: number;
  name: string;
  alias?: string | null;
  state?: string | null;
  domain_id?: number | null;
  domain?: string | null;
  group_id?: number | null;
  group?: string | null;
  traffic_source_id?: number | null;
  type?: string | null;
  cost_type?: string | null;
  keitaro_url: string | null;
}

export interface CampaignCreatePayload {
  name: string;
  country_code: string;
  offer_id: number;
  domain_id: number;
  group_id: number;
  traffic_source_id: number;
  alias?: string | null;
}

export interface CampaignCreateResponse {
  id: number;
  name: string;
  alias: string;
  country_code: string;
  offer_id: number;
  domain_id: number;
  group_id: number;
  traffic_source_id: number;
  streams_created: number;
  tracking_url?: string | null;
  keitaro_url: string | null;
}

export interface StreamOfferItem {
  offer_id: number;
  name?: string | null;
  share: number;
  state: string;
  country?: string[];
  removed_externally?: boolean;
}

export interface StreamFilterItem {
  name?: string;
  mode?: string | null;
  payload?: unknown;
}

export interface StreamInfo {
  id: number;
  campaign_id: number;
  name: string;
  type?: string | null;
  position?: number | null;
  weight?: number | null;
  schema?: string | null;
  action_type?: string | null;
  action_payload?: string | null;
  state?: string | null;
  filters: StreamFilterItem[];
  offers: StreamOfferItem[];
}

export interface HealthIssue {
  code: string;
  severity: "error" | "warning" | string;
  stream_id?: number | null;
  message: string;
}

export interface CampaignHealthSummary {
  status: "ok" | "warning" | "error" | string;
  issues: HealthIssue[];
}

export interface CampaignStreamsResponse {
  campaign: CampaignSummary;
  streams: StreamInfo[];
  health?: CampaignHealthSummary | null;
}

export interface StreamOfferShareInput {
  offer_id: number;
  share: number;
  state?: "active" | "disabled";
}

export interface UpdateStreamOffersResponse {
  campaign_id: number;
  stream_id: number;
  offers: StreamOfferShareInput[];
  updated: boolean;
}

export interface OfferDiffEntry {
  offer_id: number;
  name: string;
  change: "added" | "removed" | "changed" | "unchanged";
  before_share: number | null;
  after_share: number | null;
  before_state?: string | null;
  after_state?: string | null;
}

export interface SnapshotOfferEntry {
  offer_id: number;
  name?: string;
  share: number;
  state?: string;
}

export interface PendingRollback {
  logId: number;
  campaignId: number;
  streamId: number;
  label: string;
  offers: SnapshotOfferEntry[];
}

export interface OperationLogItem {
  id: number;
  operation: string;
  resource_type: string;
  resource_id: number | null;
  summary: string;
  status: string;
  actor?: string | null;
  details?: Record<string, unknown> | null;
  created_at: string;
}

export interface CampaignTemplateItem {
  id: number;
  name: string;
  kind: "campaign" | "split";
  payload: Record<string, unknown>;
  created_at: string;
}

export interface StreamReorderResponse {
  campaign_id: number;
  stream_ids: number[];
  updated: boolean;
}

export interface StreamDriftItem {
  stream_index: number;
  stream_name: string;
  status: "in_sync" | "drift" | "missing_in_target" | "extra_in_target";
  details: string;
  offer_diff: OfferDiffEntry[];
}

export interface CampaignDiffTargetResult {
  campaign_id: number;
  campaign_name: string;
  in_sync: boolean;
  differences: StreamDriftItem[];
}

export interface CampaignDiffResponse {
  reference_campaign_id: number;
  reference_campaign_name: string;
  targets: CampaignDiffTargetResult[];
}

export interface CampaignDiffAlignItem {
  campaign_id: number;
  campaign_name: string;
  updated_streams: number;
  status: string;
  error?: string | null;
}

export interface CampaignDiffAlignResponse {
  reference_campaign_id: number;
  total: number;
  succeeded: number;
  failed: number;
  results: CampaignDiffAlignItem[];
}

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
  affected_streams: BulkStreamUpdateItem[];
}

export interface BulkStreamUpdateApplyResponse {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkStreamUpdateItem[];
}

export interface KeitaroProfileInfo {
  id: string;
  name: string;
  base_url: string;
  demo_mode: boolean;
  is_default: boolean;
}

export interface HealthNotifyResponse {
  checked_campaigns: number;
  unhealthy_campaigns: number;
  delivered_channels: string[];
  errors: string[];
  report_text: string;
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

export interface CampaignStateUpdateResponse {
  campaign_id: number;
  state: string;
  updated: boolean;
}

export interface CampaignUpdatePayload {
  name?: string;
  domain_id?: number;
  group_id?: number;
  traffic_source_id?: number;
  cost_type?: string;
  state?: string;
}

export interface StreamStateUpdateResponse {
  campaign_id: number;
  stream_id: number;
  state: string;
  updated: boolean;
}

export interface StreamCreatePayload {
  name: string;
  stream_type: "geo_redirect" | "offers";
  country_codes?: string[];
  redirect_url?: string | null;
  offer_id?: number;
  position?: number;
}

export interface StreamUpdatePayload {
  name?: string;
  country_codes?: string[];
  redirect_url?: string;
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

export interface OfferUsageStreamItem {
  campaign_id: number;
  campaign_name: string;
  campaign_state?: string | null;
  stream_id: number;
  stream_name: string;
  stream_state?: string | null;
  share: number;
  offer_state: string;
}

export interface OfferUsageResponse {
  offer: OfferItem;
  total_campaigns: number;
  total_streams: number;
  usages: OfferUsageStreamItem[];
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

export interface StreamDriftItem {
  stream_index: number;
  stream_name: string;
  status: "in_sync" | "drift" | "missing_in_target" | "extra_in_target";
  details: string;
  offer_diff: OfferDiffEntry[];
}

export interface CampaignDiffTargetResult {
  campaign_id: number;
  campaign_name: string;
  in_sync: boolean;
  differences: StreamDriftItem[];
}

export interface CampaignDiffResponse {
  reference_campaign_id: number;
  reference_campaign_name: string;
  targets: CampaignDiffTargetResult[];
}

export interface CampaignDiffAlignItem {
  campaign_id: number;
  campaign_name: string;
  updated_streams: number;
  status: string;
  error?: string | null;
}

export interface CampaignDiffAlignResponse {
  reference_campaign_id: number;
  total: number;
  succeeded: number;
  failed: number;
  results: CampaignDiffAlignItem[];
}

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
  affected_streams: BulkStreamUpdateItem[];
}

export interface BulkStreamUpdateApplyResponse {
  total: number;
  succeeded: number;
  failed: number;
  results: BulkStreamUpdateItem[];
}

export interface KeitaroProfileInfo {
  id: string;
  name: string;
  base_url: string;
  demo_mode: boolean;
  is_default: boolean;
}

export interface HealthNotifyResponse {
  checked_campaigns: number;
  unhealthy_campaigns: number;
  delivered_channels: string[];
  errors: string[];
  issues_preview: Array<{
    campaign_id: number;
    campaign_name: string;
    status: string;
    issues: string[];
  }>;
}
