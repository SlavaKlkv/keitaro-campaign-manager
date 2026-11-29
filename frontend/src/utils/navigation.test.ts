import { describe, expect, it } from "vitest";
import {
  ACTOR_TABS,
  normalizeTab,
  readInitialCampaignId,
  readInitialTab,
  shouldConfirmLeaveEditor,
} from "./navigation";

describe("ACTOR_TABS", () => {
  it("включает только вкладки с записью в журнал", () => {
    expect([...ACTOR_TABS]).toEqual(["create", "editor", "operations"]);
  });
});

describe("normalizeTab", () => {
  it("принимает актуальные вкладки и мапит legacy-ключи", () => {
    expect(normalizeTab("editor")).toBe("editor");
    expect(normalizeTab("creator")).toBe("create");
    expect(normalizeTab("bulk")).toBe("operations");
    expect(normalizeTab("unknown")).toBeNull();
    expect(normalizeTab(null)).toBeNull();
  });
});

describe("shouldConfirmLeaveEditor", () => {
  it("просит подтверждение только при уходе с грязного редактора", () => {
    expect(shouldConfirmLeaveEditor("editor", "create", true)).toBe(true);
    expect(shouldConfirmLeaveEditor("editor", "editor", true)).toBe(false);
    expect(shouldConfirmLeaveEditor("editor", "create", false)).toBe(false);
    expect(shouldConfirmLeaveEditor("create", "operations", true)).toBe(false);
  });
});

describe("readInitialTab / readInitialCampaignId", () => {
  it("приоритет: tab из URL → create deep-link → localStorage", () => {
    expect(readInitialTab("?tab=logs", () => "editor")).toBe("logs");
    expect(readInitialTab("?create=package", () => "editor")).toBe("create");
    expect(readInitialTab("", () => "references")).toBe("references");
    expect(readInitialTab("", () => null)).toBe("create");
  });

  it("читает положительный целочисленный campaign id", () => {
    expect(readInitialCampaignId("?campaign=42")).toBe(42);
    expect(readInitialCampaignId("?campaign=0")).toBeNull();
    expect(readInitialCampaignId("?campaign=abc")).toBeNull();
    expect(readInitialCampaignId("")).toBeNull();
  });
});
