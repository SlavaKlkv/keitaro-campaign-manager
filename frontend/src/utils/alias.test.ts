import { describe, expect, it } from "vitest";
import { suggestAliasFromName } from "./alias";

describe("suggestAliasFromName", () => {
  it("заменяет подчёркивания и пробелы на дефисы", () => {
    expect(suggestAliasFromName("test_kulikov_cmpn5")).toBe(
      "test-kulikov-cmpn5",
    );
    expect(suggestAliasFromName("AU Beauty Offer")).toBe("au-beauty-offer");
  });

  it("убирает недопустимые символы и схлопывает дефисы", () => {
    expect(suggestAliasFromName("  Foo@@Bar__Baz!!  ")).toBe("foo-bar-baz");
  });

  it("обрезает до 80 символов", () => {
    const long = `a_${"b".repeat(100)}`;
    expect(suggestAliasFromName(long).length).toBeLessThanOrEqual(80);
  });

  it("возвращает пустую строку для пустого или нелатинского имени", () => {
    expect(suggestAliasFromName("")).toBe("");
    expect(suggestAliasFromName("   ")).toBe("");
    expect(suggestAliasFromName("Кампания")).toBe("");
  });
});
