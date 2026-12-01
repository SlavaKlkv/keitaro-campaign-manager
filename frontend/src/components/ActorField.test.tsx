// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { ActorField } from "./ActorField";

vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  api: { listLogActors: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(api.listLogActors).mockResolvedValue(["logged-operator"]);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

function Field() {
  const [value, setValue] = useState("");
  return <ActorField value={value} onChange={setValue} />;
}

it("не добавляет введённое имя в варианты по Enter, blur и после повторного открытия", async () => {
  window.localStorage.setItem(
    "kt_studio_actor_history",
    JSON.stringify(["legacy-draft"]),
  );
  const view = render(<Field />);
  let input = screen.getByRole("combobox", { name: "Оператор" });
  fireEvent.focus(input);
  await screen.findByRole("option", { name: "logged-operator" });
  expect(screen.queryByRole("option", { name: "legacy-draft" })).toBeNull();
  fireEvent.change(input, { target: { value: "draft-operator" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.blur(input);
  view.unmount();
  render(<Field />);
  input = screen.getByRole("combobox", { name: "Оператор" });
  fireEvent.focus(input);
  await screen.findByRole("option", { name: "logged-operator" });
  expect(screen.queryByRole("option", { name: "draft-operator" })).toBeNull();
  expect(screen.queryByText(/продолжайте ввод/)).toBeNull();
});

it("обновляет варианты при фокусе, когда новое имя появилось в журнале после операции", async () => {
  render(<Field />);
  await waitFor(() => expect(api.listLogActors).toHaveBeenCalledTimes(1));
  vi.mocked(api.listLogActors).mockResolvedValue([
    "confirmed-operator",
    "logged-operator",
  ]);
  fireEvent.focus(screen.getByRole("combobox"));
  fireEvent.click(
    await screen.findByRole("option", { name: "confirmed-operator" }),
  );
  expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe(
    "confirmed-operator",
  );
});
