// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSaveDataRoomNoteMutation } from "./useDataRoomViewerQueries";
import { useSaveNoteMutation } from "./useViewerQueries";

const services = vi.hoisted(() => ({
  getSessionUserId: vi.fn(),
  saveDeckNote: vi.fn(),
  saveRoomNote: vi.fn(),
  saveToLibrary: vi.fn(),
}));

vi.mock("../services/authSession", () => ({ getSessionUserId: services.getSessionUserId }));
vi.mock("../services/deckService", () => ({ deckService: { saveToLibrary: services.saveToLibrary } }));
vi.mock("../services/noteService", () => ({ noteService: { saveNote: services.saveDeckNote } }));
vi.mock("../services/roomNoteService", () => ({ roomNoteService: { saveNote: services.saveRoomNote } }));
vi.mock("../services/dataRoomLibraryService", () => ({ dataRoomLibraryService: {} }));

const saveHooks = [
  { scope: "document", useSaveNote: useSaveNoteMutation, write: services.saveDeckNote },
  { scope: "room", useSaveNote: useSaveDataRoomNoteMutation, write: services.saveRoomNote },
] as const;

it.each(saveHooks)("commits $scope notes in submission order while allowing another note to save", async ({ useSaveNote, write }) => {
  write.mockReset();
  services.saveToLibrary.mockResolvedValue(undefined);
  let finishOlderWrite!: () => void;
  const olderWrite = new Promise<void>(resolve => { finishOlderWrite = resolve; });
  const committed = new Map<string, string>();
  write.mockImplementation(async (id: string, content: string) => {
    if (content === "Older edit") await olderWrite;
    committed.set(id, content);
  });
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => ({
    note: useSaveNote("reader", "first"),
    other: useSaveNote("reader", "second"),
  }), { wrapper });

  const older = result.current.note.mutateAsync({ content: "Older edit" });
  await waitFor(() => expect(write).toHaveBeenCalledWith("first", "Older edit", "reader"));
  const newer = result.current.note.mutateAsync({ content: "Newer edit" });
  try {
    await act(() => result.current.other.mutateAsync({ content: "Other note" }));
    expect(committed.get("second")).toBe("Other note");
    expect(write).not.toHaveBeenCalledWith("first", "Newer edit", "reader");
  } finally {
    await act(async () => {
      finishOlderWrite();
      await Promise.all([older, newer]);
    });
  }
  expect(committed.get("first")).toBe("Newer edit");
});

it.each(saveHooks)("discards a pending $scope flush when the active account changes", async ({ useSaveNote, write }) => {
  write.mockReset().mockResolvedValue(undefined);
  services.saveToLibrary.mockClear().mockResolvedValue(undefined);
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useSaveNote("reader", "original"), { wrapper });

  services.getSessionUserId.mockResolvedValue("other-reader");
  await act(async () => {
    await expect(result.current.mutateAsync({ content: "Private draft", verifyAccount: true }))
      .rejects.toThrow("Active account changed");
  });
  expect(write).not.toHaveBeenCalled();
  expect(services.saveToLibrary).not.toHaveBeenCalled();

  services.getSessionUserId.mockResolvedValue("reader");
  await act(() => result.current.mutateAsync({ content: "Private draft", verifyAccount: true }));
  expect(write).toHaveBeenCalledExactlyOnceWith("original", "Private draft", "reader");
});
