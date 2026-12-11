// Newer Node releases expose a disabled global that can shadow jsdom storage.
Object.defineProperty(globalThis, "localStorage", {
  configurable: true, value: globalThis.jsdom.window.localStorage,
});
