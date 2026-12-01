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
  campaign_revision?: string | null;
  /** Только в ответе PUT: false, если сохранение без фактических изменений. */
  updated?: boolean | null;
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

export interface StreamOfferShareInput {
  offer_id: number;
  share: number;
  state?: "active" | "disabled";
}

export interface UpdateStreamOffersResponse {
  revision?: string | null;
  campaign_id: number;
  stream_id: number;
  offers: StreamOfferShareInput[];
  updated: boolean;
}

export interface StreamReorderResponse {
  revision?: string | null;
  campaign_id: number;
  stream_ids: number[];
  updated: boolean;
}

export interface StreamStateUpdateResponse {
  revision?: string | null;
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
