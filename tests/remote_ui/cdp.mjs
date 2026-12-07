// A small Chrome DevTools Protocol client (node only, no package): launch headless Chrome,
// emulate a phone, evaluate in the page, tap, type, take screenshots.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Phones as their browsers report them (CSS pixels, device pixel ratio, user agent).
export const DEVICES = {
  "iphone-15": {
    width: 393, height: 852, scale: 3, insets: { top: 59, bottom: 34, left: 0, right: 0 },
    agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  },
  "pixel-7": {
    width: 412, height: 915, scale: 2.625, insets: { top: 24, bottom: 16, left: 0, right: 0 },
    agent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  },
  "small-360": {
    width: 360, height: 780, scale: 3, insets: { top: 24, bottom: 0, left: 0, right: 0 },
    agent: "Mozilla/5.0 (Linux; Android 13; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  },
};

export class Browser {
  constructor(chrome) {
    this.chrome = chrome;
    // Chrome picks a free port and writes it in the profile: two suites at once never
    // share a browser (a port picked here could be one another Chrome holds).
    this.port = 0;
    this.profile = mkdtempSync(join(tmpdir(), "joinery-ui-chrome-"));
    this.next = 0;
    this.waiting = new Map();
    this.errors = [];
  }

  async open() {
    this.process = spawn(this.chrome, [
      "--headless=new", `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.profile}`,
      "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
      // WebGL for the 3D viewer, drawn in software: the same on every machine, no GPU.
      "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "about:blank",
    ], { stdio: "ignore" });
    let url = "";
    for (let i = 0; i < 300 && !url; i += 1) {
      try {
        if (!this.port) this.port = Number(readFileSync(join(this.profile, "DevToolsActivePort"), "utf8").split("\n")[0]) || 0;
        if (!this.port) throw new Error("no port yet");
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
        url = (list.find((entry) => entry.type === "page") || {}).webSocketDebuggerUrl || "";
      } catch (error) { /* not up yet */ }
      if (!url) await sleep(100);
    }
    if (!url) throw new Error("Chrome didn't start");
    this.socket = new WebSocket(url);
    await new Promise((done) => this.socket.addEventListener("open", done));
    this.socket.addEventListener("message", (message) => {
      const data = JSON.parse(message.data);
      if (data.method === "Runtime.exceptionThrown") {
        const detail = data.params.exceptionDetails;
        this.errors.push(`exception: ${(detail.exception && detail.exception.description) || detail.text}`);
      } else if (data.method === "Log.entryAdded" && ["security", "javascript"].includes(data.params.entry.source)) {
        this.errors.push(`${data.params.entry.source}: ${data.params.entry.text}`);
      } else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
        this.errors.push(`console: ${data.params.args.map((a) => a.value || a.description).join(" ")}`);
      }
      const call = this.waiting.get(data.id);
      if (!call) return;
      this.waiting.delete(data.id);
      if (data.error) call.fail(new Error(`${data.error.message}`));
      else call.done(data.result);
    });
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    await this.send("Log.enable");
    // What the page refused under its CSP, as the page sees it.
    await this.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "window.__csp = []; addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || e.sample || '')));",
    });
  }

  send(method, params = {}) {
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) => this.waiting.set(id, { done, fail }));
  }

  async ev(expression) {
    const answer = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (answer.exceptionDetails) {
      throw new Error((answer.exceptionDetails.exception && answer.exceptionDetails.exception.description) || answer.exceptionDetails.text);
    }
    return answer.result.value;
  }

  async until(expression, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await this.ev(expression)) return true;
      } catch (error) { /* not there yet */ }
      await sleep(80);
    }
    return false;
  }

  async emulate(device, { scheme = "light", motion = "no-preference", height = null } = {}) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: device.width, height: height || device.height, deviceScaleFactor: device.scale, mobile: true,
    });
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await this.send("Emulation.setUserAgentOverride", { userAgent: device.agent });
    await this.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: scheme },
        { name: "prefers-reduced-motion", value: motion },
      ],
    });
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
    await sleep(150);
  }

  // A tap at the element's centre, as a finger would: it hits whatever is on top there.
  async tap(expression) {
    // A finger lands where the thing is once it has stopped moving (sheets slide in).
    await this.ev(`Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))), new Promise((done) => setTimeout(done, 1500))])`);
    const box = await this.ev(`(() => { const el = ${expression}; if (!el) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!box) throw new Error(`Nothing to tap: ${expression}`);
    await sleep(60);
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x, y: box.y }] });
    await sleep(40);
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(120);
  }

  // A tap at a point on the screen, whatever is there.
  async tapAt(x, y) {
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await sleep(40);
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(120);
  }

  async drag(expression, fromFraction, toFraction) {
    const box = await this.ev(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const y = box.y + box.h / 2;
    const at = (f) => box.x + box.w * f;
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at(fromFraction), y, button: "left", clickCount: 1 });
    for (let i = 1; i <= 6; i += 1) {
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at(fromFraction + ((toFraction - fromFraction) * i) / 6), y, button: "left", buttons: 1 });
      await sleep(16);
    }
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at(toFraction), y, button: "left", clickCount: 1 });
  }

  // A finger drag from [from] to [to] ({x, y}) over [ms], in [steps] moves; [lift] false
  // leaves the finger down (finish with lift()).
  // Each event carries the time it is meant to happen at, so a busy test machine can't
  // turn a quick flick into a slow drag.
  async swipe(from, to, { ms = 240, steps = 12, lift = true } = {}) {
    const start = Date.now() / 1000;
    this.touchAt = start;
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }], timestamp: start });
    for (let i = 1; i <= steps; i += 1) {
      await sleep(ms / steps);
      const x = from.x + ((to.x - from.x) * i) / steps;
      const y = from.y + ((to.y - from.y) * i) / steps;
      this.touchAt = start + (ms * i) / steps / 1000;
      await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }], timestamp: this.touchAt });
    }
    if (lift) await this.lift();
  }

  // Two fingers moving together: from [a0, b0] to [a1, b1] ({x, y} each). Apart or
  // together is a pinch; the same way is a two-finger pan.
  async twoFingers(a0, b0, a1, b1, { ms = 300, steps = 12 } = {}) {
    const start = Date.now() / 1000;
    const points = (k) => [
      { id: 0, x: a0.x + (a1.x - a0.x) * k, y: a0.y + (a1.y - a0.y) * k },
      { id: 1, x: b0.x + (b1.x - b0.x) * k, y: b0.y + (b1.y - b0.y) * k },
    ];
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points(0)[0]], timestamp: start });
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0), timestamp: start + 0.004 });
    for (let i = 1; i <= steps; i += 1) {
      await sleep(ms / steps);
      await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(i / steps), timestamp: start + (ms * i) / steps / 1000 });
    }
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + ms / 1000 + 0.4 });
    await sleep(80);
  }

  // Two quick taps at one point. Each event carries the time it is meant to happen at,
  // so a busy machine can't stretch a double tap into two single ones.
  async doubleTapAt(x, y) {
    const start = Date.now() / 1000;
    for (let i = 0; i < 2; i += 1) {
      await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }], timestamp: start + i * 0.11 });
      await sleep(30);
      await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + i * 0.11 + 0.035 });
      await sleep(70);
    }
    await sleep(350);
  }

  async lift() {
    const at = this.touchAt ? { timestamp: this.touchAt + 0.008 } : {};
    this.touchAt = 0;
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], ...at });
    await sleep(60);
  }

  async type(text) {
    await this.send("Input.insertText", { text });
  }

  async key(key, code = key, keyCode = 0) {
    await this.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
    await sleep(60);
  }

  async shot(path) {
    await sleep(400);
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(data, "base64"));
  }

  close() {
    try { this.process.kill(); } catch (error) { /* gone */ }
    setTimeout(() => rmSync(this.profile, { recursive: true, force: true }), 300);
  }
}

// Checks run inside the page: names, target sizes, contrast, overflow.
export const PAGE_CHECKS = String.raw`
window.__ui = (() => {
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.display === "none" || s.visibility === "hidden") return false;
      // Faded only while it animates in counts as shown.
      if (Number(s.opacity) < 0.99 && !node.getAnimations().some((a) => a.playState === "running")) return false;
      if (node.tagName === "DIALOG" && !node.open) return false;
    }
    // Under an open modal only the modal counts.
    const modal = document.querySelector("dialog[open]");
    if (modal && !modal.contains(el)) return false;
    return true;
  };
  const describe = (el) => (el.getAttribute("aria-label") || el.textContent || el.id || el.className || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60);
  const parse = (c) => {
    let m = /^rgba?\(([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = /^color\(srgb ([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[\s\/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  };
  const over = (top, under) => {
    const a = top[3];
    return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
  };
  const background = (el) => {
    const layers = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.backgroundImage !== "none" || node.tagName === "IMG") return null;
      const c = parse(s.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 0.99) break; }
      if (node.classList.contains("compare")) return null;
    }
    let colour = [255, 255, 255, 1];
    if (!layers.length || layers[layers.length - 1][3] < 0.99) colour = parse(getComputedStyle(document.body).backgroundColor) || colour;
    for (let i = layers.length - 1; i >= 0; i -= 1) colour = over(layers[i], colour);
    return colour;
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  return {
    shown,
    names() {
      const bad = [];
      for (const el of document.querySelectorAll("button, [role=button], a[href], summary")) {
        if (!shown(el)) continue;
        const name = (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim();
        if (!name) bad.push(el.outerHTML.slice(0, 80));
      }
      for (const el of document.querySelectorAll("input, textarea, select")) {
        if (!shown(el) && !((el.type === "checkbox" || el.type === "radio") && shown(el.closest("label") || el))) continue;
        if (!(el.labels && el.labels.length) && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) bad.push(el.outerHTML.slice(0, 80));
      }
      return bad;
    },
    targets(min = 44) {
      const bad = [];
      for (const el of document.querySelectorAll("button, [role=button], a[href], summary, input, textarea")) {
        const target = el.type === "checkbox" || el.type === "radio" ? el.closest("label") || el : el;
        if (!shown(target)) continue;
        const r = target.getBoundingClientRect();
        if (Math.round(r.height) < min || Math.round(r.width) < min) bad.push(describe(el) + " " + Math.round(r.width) + "x" + Math.round(r.height));
      }
      return bad;
    },
    contrast() {
      const bad = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent.trim()) continue;
        const el = text.parentElement;
        if (seen.has(el) || !shown(el)) continue;
        seen.add(el);
        const s = getComputedStyle(el);
        const fg = parse(s.color);
        const bg = background(el);
        if (!fg || !bg) continue;
        const size = parseFloat(s.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
        const need = large ? 3 : 4.5;
        const got = ratio(over(fg, bg), bg);
        if (got < need) bad.push(describe(el) + " " + got.toFixed(2));
      }
      for (const el of document.querySelectorAll("input, textarea")) {
        if (!shown(el) || !el.placeholder || el.value) continue;
        const fg = parse(getComputedStyle(el, "::placeholder").color);
        const bg = background(el);
        if (fg && bg && ratio(over(fg, bg), bg) < 4.5) bad.push("placeholder of " + describe(el) + " " + ratio(over(fg, bg), bg).toFixed(2));
      }
      return bad;
    },
    overflow() {
      const bad = [];
      if (document.documentElement.scrollWidth > innerWidth + 1) bad.push("page " + document.documentElement.scrollWidth + " > " + innerWidth);
      for (const el of document.querySelectorAll(".chat, .sheet-body, .page")) {
        if (shown(el) && el.scrollWidth > el.clientWidth + 1) bad.push(el.className + " " + el.scrollWidth + " > " + el.clientWidth);
      }
      return bad;
    },
    byText(selector, text) {
      return [...document.querySelectorAll(selector)].find((el) => shown(el) && (el.textContent.trim() === text || el.getAttribute("aria-label") === text)) || null;
    },
  };
})();
`;
