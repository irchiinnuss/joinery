// Open the loopback export with a disposable browser profile.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.log(JSON.stringify({ ok: null, detail: "Web smoke test needs Node.js 22 or later." }));
  process.exit(0);
}

const [chromium, url] = process.argv.slice(2);
const profile = await mkdtemp(join(tmpdir(), "joinery-share-web-"));
const browser = spawn(chromium, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--enable-unsafe-swiftshader",
  "about:blank",
], { stdio: "ignore" });
let spawnError;
browser.on("error", error => { spawnError = error; });
let socket;

async function until(read, message, timeout) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(message);
}

try {
  const port = await until(async () => {
    if (spawnError || browser.exitCode !== null) throw spawnError ?? new Error("Chromium exited during startup.");
    try {
      return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return "";
    }
  }, "Chromium did not open its debugging port.", 8000);
  const pageList = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
  const targets = await pageList.json();
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chromium did not accept the connection.")), 3000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("Could not connect to Chromium."));
    }, { once: true });
  });

  const pending = new Map();
  const errors = [];
  let id = 0;
  socket.addEventListener("message", event => {
    const data = JSON.parse(event.data);
    if (data.method === "Runtime.exceptionThrown") {
      const error = data.params.exceptionDetails;
      errors.push(error.exception?.description ?? error.text);
    }
    if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
      errors.push(data.params.args.map(arg => arg.value ?? arg.description).join(" "));
    }
    const call = pending.get(data.id);
    if (call) {
      pending.delete(data.id);
      clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error.message));
      else call.resolve(data.result);
    }
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const number = ++id;
      const timer = setTimeout(() => {
        pending.delete(number);
        reject(new Error(`Chromium stopped answering ${method}.`));
      }, 3000);
      pending.set(number, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: number, method, params }));
    });
  }
  async function evaluate(expression) {
    const answer = await send("Runtime.evaluate", { expression, returnByValue: true });
    return answer.result.value;
  }
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.joinerySmoke = { contexts: 0, frames: 0, input: false };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const result = getContext.call(this, type, ...args);
      if (result && /^webgl/.test(type)) window.joinerySmoke.contexts++;
      return result;
    };
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => frame(time => {
      callback(time);
      window.joinerySmoke.frames++;
    });
    window.addEventListener("keydown", event => {
      if (event.isTrusted && event.target instanceof HTMLCanvasElement) window.joinerySmoke.input = true;
    }, true);
  ` });
  const navigation = await send("Page.navigate", { url });
  if (navigation.errorText) throw new Error(navigation.errorText);
  await until(async () => {
    const state = await evaluate(`(() => ({
      ready: !!document.querySelector("canvas") && !document.querySelector("#status"),
      notice: document.querySelector("#status-notice")?.innerText,
      smoke: window.joinerySmoke
    }))()`);
    if (state?.notice) throw new Error(state.notice);
    if (errors.length) throw new Error(errors[0]);
    return state?.ready && state.smoke?.contexts && state.smoke?.frames >= 3;
  }, "Godot did not finish startup and render frames.", 30000);
  const before = await evaluate(`document.querySelector("canvas").focus(); window.joinerySmoke.frames`);
  const key = { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await until(async () => {
    if (errors.length) throw new Error(errors[0]);
    return evaluate(`window.joinerySmoke.input && window.joinerySmoke.frames >= ${before + 3}`);
  }, "The game canvas did not receive input and continue rendering.", 3000);
  console.log(JSON.stringify({ ok: true, detail: "Started in Chromium, received keyboard input and continued rendering." }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, detail: error.message.slice(0, 600) }));
} finally {
  socket?.close();
  browser.kill();
  await delay(300);
  if (browser.exitCode === null && browser.signalCode === null) browser.kill("SIGKILL");
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
