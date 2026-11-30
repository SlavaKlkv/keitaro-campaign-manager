// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pagination } from "./Pagination";

afterEach(() => {
  cleanup();
});

function openPageJump(page = 2, totalItems = 100, perPage = 20) {
  const onPageChange = vi.fn();
  render(
    <Pagination
      totalItems={totalItems}
      page={page}
      perPage={perPage}
      onPageChange={onPageChange}
      onPerPageChange={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: `Страница ${page}. Ввести номер страницы` }),
  );
  const input = screen.getByRole("textbox", {
    name: /Номер страницы от 1 до/,
  }) as HTMLInputElement;
  return { onPageChange, input };
}

describe("Pagination PageJump", () => {
  it("подтверждает ввод по Enter", () => {
    const { onPageChange, input } = openPageJump();
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.submit(input.closest("form")!);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(5);
  });

  it("подтверждает ввод кликом по кнопке перехода", () => {
    const { onPageChange, input } = openPageJump();
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Перейти к странице" }));
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(4);
  });

  it("подтверждает ввод при потере фокуса (blur) с валидным номером", () => {
    const { onPageChange, input } = openPageJump();
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.blur(input);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(3);
  });

  it("не вызывает onPageChange при отмене по Escape", () => {
    const { onPageChange, input } = openPageJump();
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it("не вызывает onPageChange при невалидном или пустом значении", () => {
    const { onPageChange, input } = openPageJump(2, 100, 20);
    const reportValidity = vi
      .spyOn(input, "reportValidity")
      .mockImplementation(() => false);

    fireEvent.change(input, { target: { value: "999" } });
    fireEvent.submit(input.closest("form")!);
    expect(reportValidity).toHaveBeenCalledTimes(1);
    expect(onPageChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
