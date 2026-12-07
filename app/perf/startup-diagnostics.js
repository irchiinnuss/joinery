// Installed by the native profiler only, before application modules execute.
(() => {
  const write = (value) => window.__TAURI_INTERNALS__.invoke("perf_mark", {
    name: String(value).replace(/[\r\n]/g, " ").slice(0, 1000)
  }).catch(() => {});
  window.addEventListener("error", event => write("error " + event.message + " " + event.filename + ":" + event.lineno));
  window.addEventListener("unhandledrejection", event => write("rejection " + String(event.reason)));
  window.addEventListener("load", () => write("document-" + document.visibilityState));
  document.addEventListener("visibilitychange", () => write("visibility-" + document.visibilityState));
})();
