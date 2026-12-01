import { describe, expect, it } from "vitest";
import {
  OPERATION_OPTIONS,
  operationLabel,
} from "./operationLabels";

describe("operationLabels", () => {
  it("отдаёт короткие UI-подписи для известных ключей", () => {
    expect(operationLabel("campaign.create")).toBe("Создать кампанию");
    expect(operationLabel("stream.offers.update")).toBe("Офферы потока");
    expect(operationLabel("bulk.campaign.align")).toBe("Выровнять кампании");
    expect(operationLabel("bulk.offer.replace")).toBe("Замена оффера");
    expect(operationLabel("bulk.domain.swap")).toBe("Смена домена");
  });

  it("неизвестные и пустые значения не ломает", () => {
    expect(operationLabel("custom.op")).toBe("custom.op");
    expect(operationLabel("  ")).toBe("—");
    expect(operationLabel(null)).toBe("—");
    expect(operationLabel(undefined)).toBe("—");
  });

  it("держит полный список опций фильтра", () => {
    expect(OPERATION_OPTIONS).toContain("health.notify");
    expect(OPERATION_OPTIONS).toHaveLength(22);
  });
});
