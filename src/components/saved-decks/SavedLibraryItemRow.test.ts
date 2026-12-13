// @vitest-environment jsdom
import { createElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SavedLibraryItemRow } from "./SavedLibraryItemRow";

it("tracks primary and middle clicks without intercepting native link actions", () => {
  const onOpen = vi.fn();
  render(createElement(MemoryRouter, null, createElement(SavedLibraryItemRow, {
    title: "Saved deck",
    href: "/deck",
    onOpen,
    creator: "Owner",
    type: "Deck",
    tags: [],
    savedDateLabel: "",
    note: null,
    actions: null,
  })));
  const link = screen.getByRole("link", { name: "Saved deck" });

  expect(fireEvent.click(link)).toBe(true);
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(fireEvent(link, new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }))).toBe(true);
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(fireEvent(link, new MouseEvent("auxclick", { button: 2, bubbles: true, cancelable: true }))).toBe(true);
  expect(onOpen).toHaveBeenCalledTimes(2);
});
