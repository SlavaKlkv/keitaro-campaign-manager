import type {
  CampaignStreamsResponse,
  StreamCreatePayload,
  StreamInfo,
  StreamOfferShareInput,
  StreamReorderResponse,
  StreamStateUpdateResponse,
  StreamUpdatePayload,
  UpdateStreamOffersResponse,
} from "../types";
import { requestJson, conditionalHeaders } from "./http";

export const streamsApi = {
  getCampaignStreams: (campaignId: number) =>
    requestJson<CampaignStreamsResponse>(
      `/api/v1/campaigns/${campaignId}/streams`,
    ),
  updateStreamOffers: (
    campaignId: number,
    streamId: number,
    offers: StreamOfferShareInput[],
    revision?: string | null,
  ) =>
    requestJson<UpdateStreamOffersResponse>(
      `/api/v1/campaigns/${campaignId}/streams/${streamId}/offers`,
      {
        method: "PUT",
        headers: conditionalHeaders(revision),
        body: JSON.stringify({ offers }),
      },
    ),
  createStream: (
    campaignId: number,
    payload: StreamCreatePayload,
    revision?: string | null,
  ) =>
    requestJson<StreamInfo>("/api/v1/streams", {
      method: "POST",
      headers: conditionalHeaders(revision),
      body: JSON.stringify({ ...payload, campaign_id: campaignId }),
    }),
  updateStream: (
    streamId: number,
    payload: StreamUpdatePayload,
    revision?: string | null,
  ) =>
    requestJson<StreamInfo>(`/api/v1/streams/${streamId}`, {
      method: "PUT",
      headers: conditionalHeaders(revision),
      body: JSON.stringify(payload),
    }),
  deleteStream: (streamId: number, revision?: string | null) =>
    requestJson<{
      deleted: boolean;
      campaign_id: number;
      stream_id: number;
      revision?: string | null;
    }>(`/api/v1/streams/${streamId}`, {
      method: "DELETE",
      headers: conditionalHeaders(revision),
    }),
  enableStream: (streamId: number, revision?: string | null) =>
    requestJson<StreamStateUpdateResponse>(
      `/api/v1/streams/${streamId}/enable`,
      {
        method: "POST",
        headers: conditionalHeaders(revision),
      },
    ),
  disableStream: (streamId: number, revision?: string | null) =>
    requestJson<StreamStateUpdateResponse>(
      `/api/v1/streams/${streamId}/disable`,
      {
        method: "POST",
        headers: conditionalHeaders(revision),
      },
    ),
  reorderStreams: (
    campaignId: number,
    stream_ids: number[],
    revision?: string | null,
  ) =>
    requestJson<StreamReorderResponse>(
      `/api/v1/campaigns/${campaignId}/streams/reorder`,
      {
        method: "PUT",
        headers: conditionalHeaders(revision),
        body: JSON.stringify({ stream_ids }),
      },
    ),
};
