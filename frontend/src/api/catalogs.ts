import type {
  HealthNotifyResponse,
  KeitaroProfileInfo,
  MetaResponse,
  OfferDetailResponse,
  OfferUsageResponse,
} from "../types";
import { requestJson, fetchHealth } from "./http";

export const catalogsApi = {
  getHealth: () => fetchHealth(),
  getMeta: (refresh = false) =>
    requestJson<MetaResponse>(
      refresh ? "/api/v1/meta?refresh=true" : "/api/v1/meta",
    ),
  getOffer: (offerId: number) =>
    requestJson<OfferDetailResponse>(`/api/v1/offers/${offerId}`),
  getOfferUsage: (offerId: number) =>
    requestJson<OfferUsageResponse>(`/api/v1/offers/${offerId}/usage`),
  listProfiles: () =>
    requestJson<KeitaroProfileInfo[]>("/api/v1/meta/profiles"),
  notifyHealth: () =>
    requestJson<HealthNotifyResponse>("/api/v1/campaigns/health/notify", {
      method: "POST",
    }),
};
