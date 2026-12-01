import type { HealthIssue } from "./health";
import type { StreamInfo } from "./streams";

export interface CampaignSummary {
  revision?: string | null;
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

export interface CampaignHealthSummary {
  status: "ok" | "warning" | "error" | string;
  issues: HealthIssue[];
}

export interface CampaignStreamsResponse {
  revision?: string | null;
  campaign: CampaignSummary;
  streams: StreamInfo[];
  health?: CampaignHealthSummary | null;
}

export interface CampaignStateUpdateResponse {
  revision?: string | null;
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
