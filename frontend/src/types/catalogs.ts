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
