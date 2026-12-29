import "@testing-library/jest-dom/vitest";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  globalThis.DOMMatrixReadOnly = class DOMMatrixReadOnly {
    m11 = 1;
    m22 = 1;
    m41 = 0;
    m42 = 0;
    constructor() {}
  } as unknown as typeof DOMMatrixReadOnly;
}
