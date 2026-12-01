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
