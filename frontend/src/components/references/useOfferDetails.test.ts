// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { OfferDetailResponse } from "../../types";
import { useOfferDetails } from "./useOfferDetails";
vi.mock("../../api/client", () => ({
  api: { getOffer: vi.fn(), getOfferUsage: vi.fn() },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("поздний ответ не возвращает закрытую карточку оффера", async () => {
  let resolve!: (data: OfferDetailResponse) => void;
  vi.mocked(api.getOffer).mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  const { result } = renderHook(() => useOfferDetails());
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.handleLoadOfferDetail(1);
  });
  act(() => result.current.closeDetail());
  await act(async () => {
    resolve({ id: 1, name: "A", country: [] });
    await pending;
  });
  expect(result.current.selectedOfferId).toBeNull();
  expect(result.current.offerDetail).toBeNull();
});
