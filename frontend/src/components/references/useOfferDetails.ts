import { useRef, useState } from "react";
import { api, ApiError } from "../../api/client";
import type { OfferDetailResponse, OfferUsageResponse } from "../../types";

export function useOfferDetails() {
  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(null);
  const [offerDetail, setOfferDetail] = useState<OfferDetailResponse | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [usageOfferId, setUsageOfferId] = useState<number | null>(null);
  const [offerUsage, setOfferUsage] = useState<OfferUsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);

  const detailRequest = useRef(0);
  const usageRequest = useRef(0);

  const handleLoadOfferDetail = async (offerId: number) => {
    const request = ++detailRequest.current;
    if (selectedOfferId === offerId && offerDetail && !detailError) {
      setSelectedOfferId(null);
      setOfferDetail(null);
      return;
    }
    setSelectedOfferId(offerId);
    setOfferDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const data = await api.getOffer(offerId);
      if (request !== detailRequest.current) return;
      setOfferDetail(data);
    } catch (err) {
      if (request !== detailRequest.current) return;
      setDetailError(
        err instanceof ApiError
          ? err.message
          : "Не удалось загрузить детали оффера",
      );
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  };

  const handleLoadOfferUsage = async (offerId: number) => {
    const request = ++usageRequest.current;
    if (usageOfferId === offerId && offerUsage && !usageError) {
      setUsageOfferId(null);
      setOfferUsage(null);
      return;
    }
    setUsageOfferId(offerId);
    setOfferUsage(null);
    setUsageError(null);
    setUsageLoading(true);
    try {
      const data = await api.getOfferUsage(offerId);
      if (request !== usageRequest.current) return;
      setOfferUsage(data);
    } catch (err) {
      if (request !== usageRequest.current) return;
      setUsageError(
        err instanceof ApiError
          ? err.message
          : "Не удалось проверить использование оффера",
      );
    } finally {
      if (request === usageRequest.current) setUsageLoading(false);
    }
  };

  const closeDetail = () => {
    detailRequest.current += 1;
    setSelectedOfferId(null);
    setOfferDetail(null);
    setDetailError(null);
  };
  const closeUsage = () => {
    usageRequest.current += 1;
    setUsageOfferId(null);
    setOfferUsage(null);
    setUsageError(null);
  };
  return {
    selectedOfferId,
    offerDetail,
    detailLoading,
    detailError,
    usageOfferId,
    offerUsage,
    usageLoading,
    usageError,
    handleLoadOfferDetail,
    handleLoadOfferUsage,
    closeDetail,
    closeUsage,
  };
}
