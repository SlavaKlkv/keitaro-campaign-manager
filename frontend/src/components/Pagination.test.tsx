// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPaginationItems,
  type PaginationItem,
  Pagination,
} from "./Pagination";

afterEach(() => {
  cleanup();
});

function itemLabels(items: PaginationItem[]): Array<number | string> {
  return items.map((item) => {
    if (item.type === "edge") {
      return item.page === 1 ? "первая" : "последняя";
    }
    if (item.type === "page" || item.type === "current") {
      return item.page;
    }
    if (item.type === "prev") return "<";
    return ">";
  });
}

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

describe("buildPaginationItems", () => {
  it("1–5 страниц: только номера", () => {
    expect(itemLabels(buildPaginationItems(1, 3))).toEqual([1, 2, 3]);
    expect(itemLabels(buildPaginationItems(3, 5))).toEqual([1, 2, 3, 4, 5]);
  });

  it("от 5 страниц: всегда ровно 5 элементов", () => {
    for (let total = 5; total <= 20; total += 1) {
      for (let current = 1; current <= total; current += 1) {
        expect(
          buildPaginationItems(current, total),
          `${current}/${total}`,
        ).toHaveLength(5);
      }
    }
  });

  it("6+: края — слова, центр — только 2…T-1", () => {
    expect(itemLabels(buildPaginationItems(1, 6))).toEqual([
      "первая",
      "<",
      2,
      ">",
      "последняя",
    ]);
    expect(itemLabels(buildPaginationItems(3, 6))).toEqual([
      "первая",
      "<",
      3,
      ">",
      "последняя",
    ]);
    expect(itemLabels(buildPaginationItems(6, 6))).toEqual([
      "первая",
      "<",
      5,
      ">",
      "последняя",
    ]);
    expect(itemLabels(buildPaginationItems(4, 7))).toEqual([
      "первая",
      "<",
      4,
      ">",
      "последняя",
    ]);
    expect(itemLabels(buildPaginationItems(8, 15))).toEqual([
      "первая",
      "<",
      8,
      ">",
      "последняя",
    ]);
  });
});

describe("Pagination arrows", () => {
  it("на ≤5 страницах показывает все номера без шевронов", () => {
    render(
      <Pagination
        totalItems={30}
        page={1}
        perPage={10}
        onPageChange={vi.fn()}
        onPerPageChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Страница 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Страница 3" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Предыдущая страница" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Следующая страница" }),
    ).toBeNull();
  });

  it("6+: края — надписи первая/последняя, стрелки вокруг центра", () => {
    const onPageChange = vi.fn();
    render(
      <Pagination
        totalItems={144}
        page={8}
        perPage={10}
        onPageChange={onPageChange}
        onPerPageChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Вперёд" })).toBeNull();
    expect(screen.getByRole("button", { name: "Первая страница" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Последняя страница" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Предыдущая страница" }));
    expect(onPageChange).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
    expect(onPageChange).toHaveBeenCalledWith(9);

    fireEvent.click(screen.getByRole("button", { name: "Первая страница" }));
    expect(onPageChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "Последняя страница" }));
    expect(onPageChange).toHaveBeenCalledWith(15);
  });
});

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
    fireEvent.click(
      screen.getByRole("button", { name: "Подтвердить номер страницы" }),
    );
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

  it("позволяет ввод на центральной цифре даже при стрелках", () => {
    render(
      <Pagination
        totalItems={144}
        page={8}
        perPage={10}
        onPageChange={vi.fn()}
        onPerPageChange={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Страница 8. Ввести номер страницы",
      }),
    );
    expect(
      screen.getByRole("textbox", { name: /Номер страницы от 1 до/ }),
    ).toBeTruthy();
  });
});
