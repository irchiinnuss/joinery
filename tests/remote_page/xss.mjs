// Drives the phone page over hostile text (tests/remote_page/xss.py) in headless Chrome
// over the DevTools protocol (no extra package): the chat, the drawer's chats and
// projects, a saved chat, Settings, the assets and an asset. After each screen nothing of
// the payloads' making may be in the DOM, and no CSP violation or uncaught error may
// have happened. Prints one JSON line of what it saw.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [chrome, base, token, out] = process.argv.slice(2);
const debugPort = 9800 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), "joinery-chrome-"));
const browser = spawn(chrome, [
  "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const seen = { checks: [], thrown: [] };
const check = (ok, what) => seen.checks.push({ ok: !!ok, what });

async function target() {
  for (let i = 0; i < 300; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const page = list.find((entry) => entry.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch (error) { /* not up yet */ }
    await sleep(100);
  }
  throw new Error("Chrome didn't start");
}

let socket;
let next = 0;
const waiting = new Map();
function send(method, params = {}) {
  const id = ++next;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((done, fail) => waiting.set(id, { done, fail }));
}

async function evaluate(expression) {
  const answer = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (answer.exceptionDetails) throw new Error(JSON.stringify(answer.exceptionDetails));
  return answer.result.value;
}

async function until(expression, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expression)) return true;
    await sleep(100);
  }
  return false;
}

// Anything the payloads could have made: their marked elements, any inline script,
// handler attribute or script URL, and the flag their scripts would set.
const MADE = `(() => {
  const found = [];
  for (const node of document.querySelectorAll("*")) {
    if (node.hasAttribute("data-pwn")) found.push("data-pwn on " + node.tagName);
    if (node.tagName === "SCRIPT" && !node.src) found.push("inline script");
    if (node.tagName === "STYLE" && node.closest("body")) found.push("style in body");
    for (const attr of node.attributes) {
      if (/^on/i.test(attr.name)) found.push(attr.name + " on " + node.tagName);
      // A URL attribute only: an aria-label may say "javascript:" as text.
      if (/^(href|src|action|formaction|xlink:href|data|poster)$/i.test(attr.name) && /^\\s*javascript:/i.test(attr.value)) found.push(attr.name + "=javascript: on " + node.tagName);
    }
  }
  if (window.__pwn) found.push("a payload ran");
  return found.concat(window.__violations || []);
})()`;

async function clean(what) {
  const made = await evaluate(MADE);
  check(made.length === 0, `${what}: nothing of the payloads' making (${made.slice(0, 5).join("; ")})`);
}

async function shot(name) {
  await sleep(300);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `xss-${name}.png`), Buffer.from(data, "base64"));
}

const tap = (selector) => evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (n) n.click(); return !!n; })()`);

async function main() {
  socket = new WebSocket(await target());
  await new Promise((done) => socket.addEventListener("open", done));
  socket.addEventListener("message", (message) => {
    const data = JSON.parse(message.data);
    if (data.method === "Runtime.exceptionThrown") {
      seen.thrown.push(data.params.exceptionDetails?.exception?.description || data.params.exceptionDetails?.text || "error");
      return;
    }
    const call = waiting.get(data.id);
    if (!call) return;
    waiting.delete(data.id);
    if (data.error) call.fail(new Error(data.error.message));
    else call.done(data.result);
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__violations = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__violations.push("CSP " + e.violatedDirective + " " + e.blockedURI));`,
  });
  await send("Network.enable");
  await send("Network.setCookie", { name: "joinery_remote", value: token, url: base, httpOnly: true, secure: true, sameSite: "Strict" });
  await send("Page.navigate", { url: `${base}/` });

  check(await until(`!!document.querySelector(".link.live")`, 10000), "The open project's chat opens");
  check(await until(`!!document.querySelector(".change")`), "The change card shows");
  check(await until(`document.body.innerText.includes("data-pwn")`), "The payloads show as text");
  check(await evaluate(`document.querySelector(".topbar")?.textContent.includes("<img data-pwn")`), "The project's name shows as text");
  await clean("chat");
  await shot("chat");

  await evaluate(`[...document.querySelectorAll(".change button")].find((b) => b.textContent === "Open the change")?.click()`);
  await sleep(800);
  await clean("the opened change");
  await shot("change");

  await tap('[aria-controls="drawer"]');
  check(await until(`document.querySelector("#app").dataset.panel === "drawer"`), "The drawer opens");
  check(await until(`document.querySelectorAll("#drawer .chat-row").length >= 1`), "The saved chat is listed");
  await clean("drawer");
  await shot("drawer");
  await tap("#drawer .chat-row:not(.current)");
  await sleep(1200);
  await clean("the saved chat");
  await shot("saved-chat");

  await tap('[aria-controls="drawer"]');
  await sleep(400);
  await tap("#drawer .project-switch");
  await sleep(800);
  await clean("projects");
  await shot("projects");
  await tap("#drawer .settings-row");
  await sleep(800);
  await clean("settings");
  await evaluate(`document.querySelector("dialog[open]")?.close()`);
  await evaluate(`document.querySelector("#project-list .row:not(.all-projects)")?.click()`);
  await sleep(800);

  await tap('[aria-controls="assets"]');
  check(await until(`document.querySelectorAll("#assets .asset-row").length >= 4`, 8000), "The assets with hostile names are listed");
  await clean("assets");
  await shot("assets");
  await tap("#assets .asset-row");
  await sleep(1200);
  await clean("an asset");
  await shot("asset");

  const thrown = seen.thrown.filter((text) => !/Failed to fetch|NetworkError|AbortError/.test(text));
  check(thrown.length === 0, `no uncaught error (${thrown.slice(0, 3).join(" | ")})`);
}

main()
  .catch((error) => { seen.error = String(error.stack || error); })
  .finally(() => {
    process.stdout.write(JSON.stringify(seen) + "\n");
    browser.kill();
    setTimeout(() => { rmSync(profile, { recursive: true, force: true }); process.exit(0); }, 300);
  });
