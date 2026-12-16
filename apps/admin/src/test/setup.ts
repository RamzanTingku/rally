import { configure } from "@testing-library/react";

// A busy CI machine can need more than the default second to draw a screen. Passing tests don't get slower.
configure({ asyncUtilTimeout: 5000 });

// Node 25 ships its own global localStorage (unusable without --localstorage-file), which hides
// jsdom's. Put jsdom's Web Storage back so tests behave like a browser on every Node version.
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom) {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
  }
}
