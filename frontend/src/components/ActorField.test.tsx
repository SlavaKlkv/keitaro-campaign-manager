// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ActorField } from "./ActorField";
import { readActorHistory } from "../utils/actorHistory";

vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  api: { listLogActors: vi.fn().mockResolvedValue(["logged-operator"]) },
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function Field() {
  const [value, setValue] = useState("");
  return <ActorField value={value} onChange={setValue} />;
}

it("сохраняет целые имена по Enter и blur, восстанавливает выбор после повторного открытия", async () => {
  const view = render(<Field />);
  let input = screen.getByRole("combobox", { name: "Оператор" });
  fireEvent.focus(input);
  await screen.findByRole("option", { name: "logged-operator" });
  fireEvent.change(input, { target: { value: "new-operator" } });
  expect(readActorHistory()).toEqual([]);
  expect(screen.queryByText(/продолжайте ввод/)).toBeNull();
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(readActorHistory()).toEqual(["new-operator"]);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "second-operator" } });
  fireEvent.blur(input);
  expect(readActorHistory()).toEqual(["second-operator", "new-operator"]);
  view.unmount();
  render(<Field />);
  input = screen.getByRole("combobox", { name: "Оператор" });
  fireEvent.focus(input);
  await screen.findByRole("option", { name: "new-operator" });
  fireEvent.click(screen.getByRole("option", { name: "second-operator" }));
  expect((input as HTMLInputElement).value).toBe("second-operator");
  fireEvent.focus(input);
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
});

it("включает ранее выбранное имя в список, даже если его ещё нет в журнале", async () => {
  window.localStorage.setItem("kt_studio_actor", "previous-operator");
  render(<Field />);
  fireEvent.focus(screen.getByRole("combobox"));
  expect(
    await screen.findByRole("option", { name: "previous-operator" }),
  ).toBeTruthy();
});
