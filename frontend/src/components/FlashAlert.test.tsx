// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FlashAlert } from "./FlashAlert";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("закрывается по крестику", () => {
  const onDismiss = vi.fn();
  render(
    <FlashAlert
      message="Поток #1 обновлён"
      variant="success"
      onDismiss={onDismiss}
      autoHideMs={0}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
  expect(onDismiss).toHaveBeenCalledOnce();
});

it("автоскрывается по таймеру для success", () => {
  vi.useFakeTimers();
  const onDismiss = vi.fn();
  render(
    <FlashAlert
      message="Поток #1 обновлён"
      variant="success"
      onDismiss={onDismiss}
    />,
  );
  expect(onDismiss).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(onDismiss).toHaveBeenCalledOnce();
});

it("не автоскрывает danger без явного autoHideMs", () => {
  vi.useFakeTimers();
  const onDismiss = vi.fn();
  render(
    <FlashAlert message="Ошибка" variant="danger" onDismiss={onDismiss} />,
  );
  vi.advanceTimersByTime(30_000);
  expect(onDismiss).not.toHaveBeenCalled();
});
