// @vitest-environment jsdom
import { createElement, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NotesSidebar } from "./NotesSidebar";
import { RoomNotesSidebar } from "./RoomNotesSidebar";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), capture: vi.fn(), userId: "reader", note: "Existing note" }));
vi.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ session: { user: { id: mocks.userId } } }),
}));
vi.mock("../../services/productAnalytics", () => ({ productAnalytics: { capture: mocks.capture } }));
vi.mock("../../hooks/useDataRoomViewerQueries", () => ({
  useDataRoomNotes: () => ({ data: mocks.note, isLoading: false }),
  useSaveDataRoomNoteMutation: (userId: string, roomId: string) => ({
    mutate: (...args: unknown[]) => mocks.mutate(userId, roomId, ...args), isPending: false, isError: false,
  }),
}));
vi.mock("../../hooks/useViewerQueries", () => ({
  useInvestorNotes: () => ({ data: mocks.note, isLoading: false }),
  useSaveNoteMutation: (userId: string, deckId: string) => ({
    mutate: (...args: unknown[]) => mocks.mutate(userId, deckId, ...args), isPending: false, isError: false,
  }),
}));

afterEach(() => {
  cleanup();
  mocks.userId = "reader";
  mocks.note = "Existing note";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const sidebars = [
  ["room", (resourceId: string) =>
    createElement(RoomNotesSidebar, { isOpen: true, onClose: vi.fn(), onRequireAuth: vi.fn(), dataRoomId: resourceId })],
  ["document", (resourceId: string) =>
    createElement(NotesSidebar, { isOpen: true, onClose: vi.fn(), onRequireAuth: vi.fn(), deckId: resourceId })],
] as const;

it.each(sidebars)("keeps the previous account's %s draft out of the new reader's editor and save queue", (scope, sidebar) => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { rerender } = render(sidebar("original"));
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: `Private ${scope} note` });
  fireEvent.change(editor(), { target: { value: "Private draft" } });

  mocks.userId = "other-reader";
  mocks.note = "Other account's saved note";
  rerender(sidebar("original"));

  expect(editor().value).toBe("Other account's saved note");
  act(() => vi.advanceTimersByTime(1_000));
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
    "reader", "original", { content: "Private draft", verifyAccount: true }, expect.anything(),
  );
});

it.each(sidebars)("flushes the most recent %s draft to its original resource on navigation", (scope, sidebar) => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { rerender } = render(sidebar("original"));
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: `Private ${scope} note` });
  fireEvent.change(editor(), { target: { value: "Earlier edit" } });
  fireEvent.change(editor(), { target: { value: "Latest edit" } });
  rerender(sidebar("next"));

  expect(editor().value).toBe("Existing note");
  act(() => vi.advanceTimersByTime(1_000));
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
    "reader", "original", { content: "Latest edit", verifyAccount: true }, expect.anything(),
  );
});

it("opens notes without focusing the editor on touch, then saves edits after dismissal", () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  function Viewer() {
    const [open, setOpen] = useState(false);
    return createElement("div", null,
      createElement("button", { onClick: () => setOpen(true) }, "Notes"),
      createElement(RoomNotesSidebar, { isOpen: open, onClose: () => setOpen(false), dataRoomId: "room", onRequireAuth: vi.fn() }),
    );
  }
  render(createElement(Viewer));
  const trigger = screen.getByRole("button", { name: "Notes" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Private notes" });
  const note = screen.getByRole("textbox", { name: "Private room note" });
  expect(document.activeElement).toBe(dialog);
  expect((note as HTMLTextAreaElement).value).toBe("Existing note");
  fireEvent.change(note, { target: { value: "An edited note" } });
  expect(screen.getByRole("status").textContent).toBe("Waiting to save…");
  fireEvent.keyDown(note, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => vi.advanceTimersByTime(1_000));
  expect(document.activeElement).toBe(trigger);
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
    "reader", "room", { content: "An edited note" }, expect.anything(),
  );
});
