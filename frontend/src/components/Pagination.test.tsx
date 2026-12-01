// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPaginationItems,
  sanitizePaginationPageInput,
  type PaginationItem,
  Pagination,
} from "./Pagination";

afterEach(() => {
  cleanup();
});

function itemLabels(items: PaginationItem[]): Array<number | string> {
  return items.map((item) => {
    if (item.type === "edge") {
      return item.page;
    }
    if (item.type === "page" || item.type === "current") {
      return item.page;
    }
    if (item.type === "prev") return "<";
    return ">";
  });
}

function openPageJump(page = 8, totalItems = 150, perPage = 10) {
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

  it("6+ и C≤4: первые пять цифр в ряд", () => {
    expect(itemLabels(buildPaginationItems(1, 6))).toEqual([1, 2, 3, 4, 5]);
    expect(itemLabels(buildPaginationItems(3, 6))).toEqual([1, 2, 3, 4, 5]);
    expect(itemLabels(buildPaginationItems(4, 15))).toEqual([1, 2, 3, 4, 5]);
  });

  it("6+ на последней: центр предпоследняя, текущая справа", () => {
    expect(itemLabels(buildPaginationItems(6, 6))).toEqual([1, "<", 5, ">", 6]);
    expect(itemLabels(buildPaginationItems(15, 15))).toEqual([
      1,
      "<",
      14,
      ">",
      15,
    ]);
    const last = buildPaginationItems(15, 15);
    expect(last[2]).toEqual({ type: "page", page: 14 });
    expect(last[4]).toEqual({ type: "current", page: 15 });
  });

  it("6+ в середине: края 1 и T, текущая в центре", () => {
    expect(itemLabels(buildPaginationItems(5, 6))).toEqual([1, "<", 5, ">", 6]);
    expect(itemLabels(buildPaginationItems(5, 9))).toEqual([1, "<", 5, ">", 9]);
    expect(itemLabels(buildPaginationItems(8, 15))).toEqual([
      1,
      "<",
      8,
      ">",
      15,
    ]);
    expect(itemLabels(buildPaginationItems(14, 15))).toEqual([
      1,
      "<",
      14,
      ">",
      15,
    ]);
  });
});

describe("Pagination arrows", () => {
  it("на ≤5 страницах показывает все номера без шевронов и без ввода", () => {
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
    expect(
      screen.queryByRole("button", {
        name: /Ввести номер страницы/,
      }),
    ).toBeNull();
    expect(screen.getByText("1").closest("[aria-current='page']")).toBeTruthy();
  });

  it("6+ у начала (1–5 в ряд): без поля ввода", () => {
    render(
      <Pagination
        totalItems={150}
        page={1}
        perPage={10}
        onPageChange={vi.fn()}
        onPerPageChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Страница 5" })).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: /Ввести номер страницы/,
      }),
    ).toBeNull();
  });

  it("6+: края — цифры первой/последней, стрелки вокруг центра", () => {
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
    expect(screen.getByRole("button", { name: "Страница 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Страница 15" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Предыдущая страница" }));
    expect(onPageChange).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
    expect(onPageChange).toHaveBeenCalledWith(9);

    fireEvent.click(screen.getByRole("button", { name: "Страница 1" }));
    expect(onPageChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "Страница 15" }));
    expect(onPageChange).toHaveBeenCalledWith(15);
  });
});

describe("sanitizePaginationPageInput", () => {
  it("оставляет только цифры и режет по длине max страницы", () => {
    expect(sanitizePaginationPageInput("12a3", 2)).toBe("12");
    expect(sanitizePaginationPageInput("9999", 2)).toBe("99");
    expect(sanitizePaginationPageInput("15", 2)).toBe("15");
  });

  it("заменяет ведущий 0 следующей цифрой", () => {
    expect(sanitizePaginationPageInput("05", 2)).toBe("5");
    expect(sanitizePaginationPageInput("0", 2)).toBe("0");
    expect(sanitizePaginationPageInput("007", 3)).toBe("7");
  });
});

describe("Pagination PageJump", () => {
  it("ограничивает длину ввода числом знаков totalPages", () => {
    const { input } = openPageJump(8, 150, 10); // 15 страниц → 2 знака
    expect(input.maxLength).toBe(2);
    fireEvent.change(input, { target: { value: "999" } });
    expect(input.value).toBe("99");
  });

  it("не даёт вводить нецифровые символы и заменяет 0", () => {
    const { input } = openPageJump(8, 150, 10);
    fireEvent.change(input, { target: { value: "1a2" } });
    expect(input.value).toBe("12");
    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("0");
    fireEvent.change(input, { target: { value: "05" } });
    expect(input.value).toBe("5");
  });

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
    const { onPageChange, input } = openPageJump(8, 150, 10);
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
