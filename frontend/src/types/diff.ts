import type { OfferDiffEntry } from "./history";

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
  versions?: Record<string, string>;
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
