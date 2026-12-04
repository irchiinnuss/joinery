// Test entry: the real app, with Tauri's IPC mocked (@tauri-apps/api/mocks).
// Playwright puts a `window.__joineryMock(cmd, args)` handler in place before this
// runs (tests/e2e/mock.ts); host events are sent with `window.__emit`.
import { mockConvertFileSrc, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

declare global {
  interface Window {
    __joineryMock: (cmd: string, args: unknown) => unknown;
    __emit: (event: string, payload: unknown) => Promise<void>;
  }
}

mockConvertFileSrc("macos");
// With preview fixtures, project files load from tests/fixtures/files by name.
if ((window as unknown as { __fixtureFiles?: boolean }).__fixtureFiles) {
  (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = (p: string) =>
    `/tests/fixtures/files/${p.split("/").pop()}`;
}
// The CSP check serves project files from Tauri's real asset host instead
// (http://asset.localhost/<encoded path>, the Windows/Linux form of asset:), so
// the production Content-Security-Policy is exercised (tests/e2e/csp.spec.ts).
if ((window as unknown as { __assetHost?: boolean }).__assetHost) {
  (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string } }).__TAURI_INTERNALS__.convertFileSrc = (p: string) =>
    `http://asset.localhost/${encodeURIComponent(p)}`;
}
mockIPC((cmd, args) => window.__joineryMock(cmd, args), { shouldMockEvents: true });
window.__emit = (event, payload) => emit(event, payload);
await import("../src/main");
// Tests add a view tab, as a future one (Team) will be: ⌘1–⌘9, the menu and the sheet follow.
const tabs = await import("../src/lib/tabs.svelte");
(window as unknown as { __joineryAddTab: (view: string, label: string) => void }).__joineryAddTab = (view, label) =>
  tabs.addTab({ view: view as import("../src/lib/store.svelte").View, label });
