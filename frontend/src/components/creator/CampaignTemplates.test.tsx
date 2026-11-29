// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { CampaignTemplates } from "./CampaignTemplates";
vi.mock("../../api/client", () => ({
  api: {
    listTemplates: vi
      .fn()
      .mockResolvedValue([
        { id: 1, name: "RO split", payload: { country_code: "RO" } },
      ]),
    createTemplate: vi.fn().mockResolvedValue({ id: 2, name: "New" }),
    deleteTemplate: vi.fn().mockResolvedValue({ deleted: true }),
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("применяет выбранный шаблон и сохраняет текущие значения формы", async () => {
  const onApply = vi.fn();
  const payload = { country_code: "DE", offer_id: 42 };
  render(
    <CampaignTemplates payload={payload} onApply={onApply} onError={vi.fn()} />,
  );
  await screen.findByRole("option", { name: "RO split" });
  fireEvent.change(screen.getByLabelText("Шаблон кампании"), {
    target: { value: "1" },
  });
  expect(onApply).toHaveBeenCalledWith({ country_code: "RO" });
  fireEvent.change(
    screen.getByLabelText("Сохранить текущие настройки как шаблон"),
    { target: { value: "New" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Сохранить шаблон" }));
  await waitFor(() =>
    expect(api.createTemplate).toHaveBeenCalledWith({
      name: "New",
      kind: "campaign",
      payload,
    }),
  );
});
