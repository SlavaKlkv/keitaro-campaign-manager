// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { MetaResponse } from "../types";
import { CampaignCreator } from "./CampaignCreator";

vi.mock("../api/client", () => ({
  api: {
    createCampaign: vi.fn().mockResolvedValue({
      id: 77,
      name: "test_camp",
      alias: "alias",
      country_code: "ES",
      offer_id: 1,
      domain_id: 10,
      group_id: 20,
      traffic_source_id: 30,
      streams_created: 2,
      keitaro_url: null,
    }),
    listTemplates: vi.fn().mockResolvedValue([]),
    createTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const meta: MetaResponse = {
  offers: [
    { id: 1, name: "Offer ES", country: ["ES"] },
    { id: 2, name: "Offer DE", country: ["DE"] },
  ],
  domains: [{ id: 10, name: "d.example" }],
  groups: [{ id: 20, name: "Default", type: "campaigns" }],
  traffic_sources: [{ id: 30, name: "TS" }],
  keitaro_base_url: "",
  defaults: { domain_id: 10, group_id: 20, traffic_source_id: 30 },
  campaign_name_prefix: "test_",
};

function renderCreator(
  overrides: Partial<ComponentProps<typeof CampaignCreator>> = {},
) {
  return render(
    <CampaignCreator
      meta={meta}
      metaLoading={false}
      metaError={null}
      onReloadMeta={vi.fn()}
      onCreated={vi.fn()}
      onOpenInEditor={vi.fn()}
      {...overrides}
    />,
  );
}

describe("CampaignCreator", () => {
  it("требует выбор оффера из автокомплита", async () => {
    renderCreator();
    fireEvent.change(screen.getByLabelText("Название"), {
      target: { value: "camp1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Создать кампанию/i }));
    expect(
      await screen.findByText(
        "Выберите оффер из выпадающего списка автокомплита.",
      ),
    ).toBeTruthy();
    expect(api.createCampaign).not.toHaveBeenCalled();
  });

  it("создаёт кампанию после выбора оффера и сообщает onCreated", async () => {
    const onCreated = vi.fn();
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    renderCreator({ onCreated });
    fireEvent.change(screen.getByLabelText("Название"), {
      target: { value: "camp1" },
    });
    fireEvent.focus(screen.getByLabelText("Оффер"));
    fireEvent.click(await screen.findByRole("button", { name: /Offer ES/ }));
    fireEvent.click(screen.getByRole("button", { name: /Создать кампанию/i }));
    await waitFor(() =>
      expect(api.createCampaign).toHaveBeenCalledWith({
        name: "camp1",
        country_code: "ES",
        offer_id: 1,
        domain_id: 10,
        group_id: 20,
        traffic_source_id: 30,
        alias: "camp1",
      }),
    );
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 77 }),
    );
    expect(await screen.findByText("Кампания создана")).toBeTruthy();
    await waitFor(() =>
      expect(scrollIntoView).toHaveBeenCalledWith({
        block: "start",
        behavior: "smooth",
      }),
    );
  });

  it("подставляет алиас из названия и перестаёт после ручной правки", () => {
    renderCreator();
    const nameInput = screen.getByLabelText("Название");
    const aliasInput = screen.getByLabelText("Алиас (опционально)");

    fireEvent.change(nameInput, { target: { value: "test_kulikov_cmpn5" } });
    expect((aliasInput as HTMLInputElement).value).toBe("test-kulikov-cmpn5");
    expect(
      screen.getByText("Сгенерировано по названию — можно править"),
    ).toBeTruthy();

    fireEvent.change(aliasInput, { target: { value: "custom-alias" } });
    fireEvent.change(nameInput, { target: { value: "other_name" } });
    expect((aliasInput as HTMLInputElement).value).toBe("custom-alias");
    expect(
      screen.queryByText("Сгенерировано по названию — можно править"),
    ).toBeNull();
  });

  it("отправляет null, если алиас очистили вручную", async () => {
    renderCreator();
    fireEvent.change(screen.getByLabelText("Название"), {
      target: { value: "camp1" },
    });
    fireEvent.change(screen.getByLabelText("Алиас (опционально)"), {
      target: { value: "" },
    });
    fireEvent.focus(screen.getByLabelText("Оффер"));
    fireEvent.click(await screen.findByRole("button", { name: /Offer ES/ }));
    fireEvent.click(screen.getByRole("button", { name: /Создать кампанию/i }));
    await waitFor(() =>
      expect(api.createCampaign).toHaveBeenCalledWith(
        expect.objectContaining({ alias: null }),
      ),
    );
  });
});
