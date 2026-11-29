export { ApiError } from "./errors";
export {
  setUnauthorizedHandler,
  getStoredProfile,
  setStoredProfile,
  getStoredActor,
  setStoredActor,
  setBasicAuthCredentials,
  clearBasicAuthCredentials,
} from "./runtime";
export { triggerDownload } from "./http";
export type { HealthResponse } from "./http";
export type { LogsQueryFilters } from "./history";
import { catalogsApi } from "./catalogs";
import { campaignsApi } from "./campaigns";
import { streamsApi } from "./streams";
import { historyApi } from "./history";
import { bulkApi } from "./bulk";

export const api = {
  ...catalogsApi,
  ...campaignsApi,
  ...streamsApi,
  ...historyApi,
  ...bulkApi,
};
