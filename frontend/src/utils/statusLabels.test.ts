import { describe, expect, it } from "vitest";
import {
  entityStateLabel,
  healthStatusLabel,
  operationStatusLabel,
  syncStatusLabel,
} from "./statusLabels";

describe("statusLabels", () => {
  it("отдаёт entity state как в API", () => {
    expect(entityStateLabel("active")).toBe("active");
    expect(entityStateLabel("disabled")).toBe("disabled");
    expect(entityStateLabel("  ")).toBe("unknown");
    expect(entityStateLabel(null)).toBe("unknown");
  });

  it("отдаёт operation status без перевода", () => {
    expect(operationStatusLabel("success")).toBe("success");
    expect(operationStatusLabel("error")).toBe("error");
    expect(operationStatusLabel(undefined)).toBe("unknown");
  });

  it("форматирует health с числом issues", () => {
    expect(healthStatusLabel("ok")).toBe("ok");
    expect(healthStatusLabel("warning", 2)).toBe("warning · 2");
    expect(healthStatusLabel("error", 0)).toBe("error");
  });

  it("форматирует sync status", () => {
    expect(syncStatusLabel(true)).toBe("in sync");
    expect(syncStatusLabel(false)).toBe("diverged");
  });
});
