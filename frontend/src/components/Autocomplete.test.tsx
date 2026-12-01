// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { Autocomplete, SearchableSelect } from "./Autocomplete";

afterEach(cleanup);

it("открывает все варианты при фокусе и фильтрует без потери выбранного ID", () => {
  const change = vi.fn();
  render(
    <SearchableSelect aria-label="Домен" value="1" onValueChange={change}>
      {[
        <option key="1" value="1">
          one.example
        </option>,
        <option key="2" value="2">
          two.example
        </option>,
      ]}
    </SearchableSelect>,
  );
  const input = screen.getByRole("combobox");
  expect(input.className.split(/\s+/)).toContain("input");
  fireEvent.focus(input);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  fireEvent.change(input, { target: { value: "two" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("2");
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("отменяет поиск и не подставляет несуществующее значение справочника", () => {
  const change = vi.fn();
  render(
    <Autocomplete
      aria-label="Оффер"
      value="1"
      onValueChange={change}
      options={[{ value: "1", label: "Offer" }]}
    />,
  );
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "missing" } });
  fireEvent.blur(input);
  expect((input as HTMLInputElement).value).toBe("Offer");
  expect(change).not.toHaveBeenCalled();
});

it("не подмешивает .input, если передан свой className (topbar)", () => {
  render(
    <Autocomplete
      aria-label="Профиль"
      className="topbar-select"
      value="a"
      onValueChange={() => {}}
      options={[{ value: "a", label: "A" }]}
    />,
  );
  const input = screen.getByRole("combobox");
  expect(input.className.split(/\s+/)).toContain("topbar-select");
  expect(input.className.split(/\s+/)).not.toContain("input");
});

it("сохраняет новое имя оператора и позволяет выбрать существующее мышью", () => {
  function Field() {
    const [value, setValue] = useState("");
    return (
      <Autocomplete
        value={value}
        onValueChange={setValue}
        allowCustom
        options={[{ value: "admin", label: "admin" }]}
      />
    );
  }
  render(<Field />);
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("option"));
  expect((input as HTMLInputElement).value).toBe("admin");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "new operator" } });
  fireEvent.blur(input);
  expect((input as HTMLInputElement).value).toBe("new operator");
});
