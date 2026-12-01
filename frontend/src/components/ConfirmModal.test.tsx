// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmModal } from "./ConfirmModal";

afterEach(cleanup);
it("удерживает фокус, отменяет по Escape и возвращает фокус инициатору", () => {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  trigger.focus();
  const cancel = vi.fn();
  const { unmount } = render(
    <ConfirmModal
      open
      title="Проверка"
      message="Сбросить?"
      confirmLabel="Сбросить"
      cancelLabel="Остаться"
      onConfirm={vi.fn()}
      onCancel={cancel}
    />,
  );
  const safe = screen.getByRole("button", { name: "Остаться" });
  const danger = screen.getByRole("button", { name: "Сбросить" });
  expect(document.activeElement).toBe(safe);
  fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(danger);
  fireEvent.keyDown(window, { key: "Tab" });
  expect(document.activeElement).toBe(safe);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(cancel).toHaveBeenCalledOnce();
  unmount();
  expect(document.activeElement).toBe(trigger);
  expect(document.body.style.overflow).toBe("");
  trigger.remove();
});

it("в режиме prompt передаёт введённое значение", () => {
  const onConfirm = vi.fn();
  render(
    <ConfirmModal
      open
      title="Пресет"
      message="Название:"
      confirmLabel="Сохранить"
      promptDefault="Geo ES (50/50)"
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  const input = screen.getByRole("textbox");
  expect(input).toHaveProperty("value", "Geo ES (50/50)");
  fireEvent.change(input, { target: { value: "My preset" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  expect(onConfirm).toHaveBeenCalledWith("My preset");
});
