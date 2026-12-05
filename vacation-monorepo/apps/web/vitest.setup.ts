import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => cleanup());

// Unit tests run in mock mode, which never reaches CopilotKit. Stubbing it
// keeps its large client bundle (and Lit web components) out of jsdom.
vi.mock("@copilotkit/react-core/v2", () => ({
  useAgent: () => {
    throw new Error("useAgent is live-mode only");
  },
  useCopilotKit: () => {
    throw new Error("useCopilotKit is live-mode only");
  },
  useRenderActivityMessage: () => ({ renderActivityMessage: () => null, findRenderer: () => null }),
}));

// Browser APIs Radix (popover, slider, tooltip) expects and jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

Element.prototype.scrollIntoView ??= function scrollIntoView() {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
