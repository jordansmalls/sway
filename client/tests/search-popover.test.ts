import { describe, expect, test } from "bun:test";
import { shouldCloseSearchPopoverOnBlur } from "../src/lib/search-popover";

interface MockNode {
  name: string;
  children: MockNode[];
  contains(other: MockNode | null): boolean;
}

function createNode(name: string, children: MockNode[] = []): MockNode {
  const node: MockNode = {
    name,
    children,
    contains(other: MockNode | null): boolean {
      if (!other) return false;
      if (other === node) return true;
      return node.children.some((child) => child.contains(other));
    },
  };
  return node;
}

describe("shouldCloseSearchPopoverOnBlur", () => {
  const resultButton = createNode("result-button");
  const searchInput = createNode("search-input");
  const searchContainer = createNode("search-container", [searchInput, resultButton]);
  const requestedByInput = createNode("requested-by-input");
  const cancelButton = createNode("cancel-button");
  const dialogContent = createNode("dialog-content", [
    searchContainer,
    requestedByInput,
    cancelButton,
  ]);
  const body = createNode("body", [dialogContent]);

  test("does not close when relatedTarget is null (keyboard dismiss or window blur)", () => {
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, null)).toBe(false);
  });

  test("does not close when focus moves inside the search container", () => {
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, resultButton)).toBe(false);
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, searchInput)).toBe(false);
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, searchContainer)).toBe(false);
  });

  test("does not close when focus falls back to an ancestor like Radix DialogContent or body", () => {
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, dialogContent)).toBe(false);
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, body)).toBe(false);
  });

  test("closes when focus moves to a sibling/outside control (e.g. Tab to another field)", () => {
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, requestedByInput)).toBe(true);
    expect(shouldCloseSearchPopoverOnBlur(searchContainer, cancelButton)).toBe(true);
  });

  test("does not close when container ref is not mounted", () => {
    expect(shouldCloseSearchPopoverOnBlur(null, requestedByInput)).toBe(false);
  });
});
