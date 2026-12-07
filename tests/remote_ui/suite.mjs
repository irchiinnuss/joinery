// The phone page's browser suite: one phone, one colour scheme, one motion setting, against
// the real Remote server and a scripted host (tests/remote_ui/harness.py). Prints one JSON
// line: {cases: [{name, ok, detail}], errors}. Screenshots go to OUT.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Browser, DEVICES, PAGE_CHECKS, sleep } from "./cdp.mjs";

const [chrome, base, mailbox, out, deviceName, scheme, motion] = process.argv.slice(2);
const device = DEVICES[deviceName];
const tag = `${deviceName}-${scheme}${motion === "reduce" ? "-still" : ""}`;
const TOKENS = { full: "everything-token", chat: "chat-token", watch: "watch-token" };
const cases = [];
const b = new Browser(chrome);
let asked = 0;

class Failed extends Error {}
function ok(value, why) {
  if (!value) throw new Failed(why);
}
function none(list, why) {
  if (list && list.length) throw new Failed(`${why}: ${list.slice(0, 6).join("; ")}`);
}

async function test(name, body) {
  const started = Date.now();
  try {
    await body();
    cases.push({ name, ok: true, ms: Date.now() - started });
  } catch (error) {
    cases.push({ name, ok: false, ms: Date.now() - started, detail: String(error instanceof Failed ? error.message : error.stack || error).slice(0, 600) });
    await shot(`FAIL-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}`).catch(() => {});
    // Leave the next case a clean chat: no panel, no sheet.
    await b.ev(`document.querySelectorAll("dialog[open]").forEach((d) => d.close())`).catch(() => {});
    await b.key("Escape", "Escape", 27).catch(() => {});
  }
}

// Ask the harness (publish events, read the host's actions, drop the server...).
async function ctl(op, extra = {}) {
  const number = String(++asked).padStart(4, "0");
  writeFileSync(join(mailbox, `req-${number}.part`), JSON.stringify({ op, ...extra }));
  renameSync(join(mailbox, `req-${number}.part`), join(mailbox, `req-${number}.json`));
  const ack = join(mailbox, `ack-${number}.json`);
  for (let i = 0; i < 600; i += 1) {
    if (existsSync(ack)) {
      const answer = JSON.parse(readFileSync(ack, "utf-8"));
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    }
    await sleep(50);
  }
  throw new Error(`The harness didn't answer ${op}`);
}

const shot = (name) => b.shot(join(out, `${tag}-${name}.png`));
const ui = (call) => b.ev(`window.__ui.${call}`);
const el = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const byText = (selector, text) => `window.__ui.byText(${JSON.stringify(selector)}, ${JSON.stringify(text)})`;
const has = (selector) => b.ev(`!!document.querySelector(${JSON.stringify(selector)}) && window.__ui.shown(document.querySelector(${JSON.stringify(selector)}))`);
const actions = async (kind) => (await ctl("actions")).filter((a) => !kind || a.kind === kind);
const panel = () => b.ev(`document.querySelector("#app")?.dataset.panel || ""`);
// What the harness's project lists: a sound, two models (one with two parts folded under
// it), a crate (its buffer and texture folded under it) and two pictures.
const ASSETS = 6;
const W = device.width;
const MID = Math.round(device.height * 0.45);
// Settled: no panel moving, no animation still running.
const settled = () => b.until(`!document.querySelector("#app.settling, #app.dragging")`, 3000);

async function signIn(who) {
  await b.send("Network.clearBrowserCookies");
  await b.send("Network.setCookie", { name: "joinery_remote", value: TOKENS[who], url: base, httpOnly: true, secure: true, sameSite: "Strict" });
}

async function openChat() {
  await b.navigate("about:blank");
  await b.navigate(`${base}/`);
  ok(await b.until(`!!document.querySelector(".link.live")`, 10000), "the chat never went live");
  await sleep(400);
}

async function inject() {
  await b.ev(PAGE_CHECKS);
}

async function a11y(screen) {
  await inject();
  none(await ui("names()"), `${screen}: controls without a name`);
  none(await ui("targets(44)"), `${screen}: targets under 44 px`);
  none(await ui("contrast()"), `${screen}: text under 4.5:1`);
  none(await ui("overflow()"), `${screen}: sideways overflow`);
}

async function closePanel() {
  if (await panel()) {
    await b.key("Escape", "Escape", 27);
    await b.until(`!document.querySelector("#app").dataset.panel`, 3000);
    await settled();
  }
}

async function main() {
  await b.open();
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_CHECKS });
  await b.emulate(device, { scheme, motion });

  // --- Pairing ------------------------------------------------------------------------
  await test("pairing: the code from the QR link fills the form", async () => {
    await b.send("Network.clearBrowserCookies");
    const code = await ctl("new_code");
    await b.navigate("about:blank");
    await b.navigate(`${base}/#pair=${code}`);
    ok(await b.until(`document.querySelector("#pair-code")?.value === ${JSON.stringify(code)}`), "code not filled");
    await a11y("pairing");
    await shot("pair");
    await b.tap(byText("button", "Pair"));
    ok(await b.until(`document.querySelector(".status.waiting")?.textContent.includes("Answer on your Mac")`), "no waiting status");
    await shot("pair-waiting");
    ok((await ctl("allow")) === 1, "no pairing request reached the Mac");
    // One project open: paired, the phone goes straight to its chat.
    ok(await b.until(`!!document.querySelector(".link.live")`, 10000), "not in the project's chat after Allow");
  });

  await test("pairing: inputs never zoom the page on iOS (16 px or more)", async () => {
    await b.navigate("about:blank");
    await b.navigate(`${base}/#pair=ABCDEFGHJK`);
    await b.until(`!!document.querySelector("#pair-code")`);
    const small = await b.ev(`[...document.querySelectorAll("input, textarea")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id)`);
    none(small, "inputs under 16 px");
  });

  // --- The chat -----------------------------------------------------------------------
  await signIn("full");
  await test("start: the only open project's chat opens by itself", async () => {
    await b.navigate("about:blank");
    await b.navigate(`${base}/`);
    ok(await b.until(`!!document.querySelector(".link.live")`, 10000), "not live");
    // The chat last at work is the one on screen: its saved turns, then the live one, once.
    ok(await b.until(`document.querySelector(".topbar h1").textContent === "A taller hedge"`, 5000), "the newest chat isn't on screen");
    ok(await b.ev(`document.querySelector(".topbar .link").textContent.includes("Harbour")`), "project name not in the top bar");
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].map((n) => n.textContent).join("|") === "Plant a hedge along the harbour wall|Make the hedge taller"`, 5000), "saved and live turns aren't merged once each");
    ok(await b.ev(`location.hash.startsWith("#p=")`), "the link doesn't name the project");
  });

  await test("chat: document turns, folded steps and Journeyman's formatting", async () => {
    ok(await b.until(`!!document.querySelector(".change")`), "no change card");
    ok(await b.ev(`[...document.querySelectorAll(".msg.you .ask")].some((p) => p.textContent === "Make the hedge taller")`), "request missing");
    ok(await b.ev(`document.querySelector(".steps .steps-label").textContent === "3 steps"`), "steps not folded into one group");
    ok(await b.ev(`!!document.querySelector(".prose strong") && document.querySelectorAll(".prose li").length === 2`), "reply Markdown not rendered");
    ok(await b.ev(`!document.querySelector(".bubble")`), "a chat bubble is back");
    const app = await b.ev(`Math.abs(document.querySelector("#app").getBoundingClientRect().height - innerHeight)`);
    ok(app < 2, `the chat isn't the screen's height (off by ${app})`);
    ok(await b.ev(`!!document.querySelector(".change .compare img.after")`), "no after picture on the change card");
    await b.ev(`document.querySelector("#chat").scrollTop = 0`);
    await shot("chat-top");
    await b.ev(`document.querySelector("#chat").scrollTop = 1e6`);
    await shot("chat");
  });

  await test("chat: steps open and close", async () => {
    await b.tap(el(".steps summary"));
    ok(await b.until(`document.querySelector(".steps details").open && document.querySelectorAll(".step-list li").length === 3`), "steps didn't open");
    await shot("chat-steps");
    await b.tap(el(".steps summary"));
    ok(await b.until(`!document.querySelector(".steps details").open`), "steps didn't close");
  });

  await test("a11y: chat screen names, targets, contrast, overflow", async () => {
    await a11y("chat");
  });

  await test("a11y: keyboard order starts at the top bar and every stop shows focus", async () => {
    await b.ev(`(() => { const start = document.createElement("span"); start.tabIndex = -1; document.body.prepend(start); start.focus(); start.remove(); })()`);
    const order = [];
    for (let i = 0; i < 4; i += 1) {
      await b.key("Tab", "Tab", 9);
      order.push(await b.ev(`(() => { const a = document.activeElement; const s = getComputedStyle(a); return { name: (a.getAttribute("aria-label") || a.textContent || a.id).trim().slice(0, 30), ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 }; })()`));
    }
    ok(order[0].name === "Chats" && order[1].name === "New chat" && order[2].name === "Assets", `order: ${order.map((o) => o.name).join(" > ")}`);
    none(order.filter((o) => !o.ring).map((o) => o.name), "no focus ring on");
    // Closed panels are out of the tab order.
    ok(await b.ev(`document.querySelector("#drawer").inert && document.querySelector("#assets").inert`), "a closed panel can take focus");
  });

  await test("review: before and after follows the finger and the slider", async () => {
    await b.ev(`document.querySelector(".compare").scrollIntoView({ block: "center" })`);
    await b.drag(el(".compare"), 0.5, 0.2);
    const split = await b.ev(`parseFloat(document.querySelector(".compare").style.getPropertyValue("--split"))`);
    ok(split > 10 && split < 30, `drag left split at ${split}`);
    await b.ev(`(() => { const s = document.querySelector(".slider"); s.value = "80"; s.dispatchEvent(new Event("input")); })()`);
    const after = await b.ev(`document.querySelector(".compare").style.getPropertyValue("--split")`);
    ok(after === "80%", `slider split ${after}`);
    ok(await b.ev(`document.querySelector(".compare img.after").naturalWidth > 0`), "after picture didn't load");
    ok(!(await panel()), "dragging the picture opened a panel");
  });

  await test("review: a change with notes must be opened before Accept", async () => {
    ok(await b.ev(`!!${byText(".change button", "Open the change")} && !${byText(".change button", "Accept")}`), "Accept offered too early");
    await b.tap(byText(".change button", "Open the change"));
    ok(await b.until(`!!${byText(".change button", "Accept")}`), "Accept not offered after opening");
    ok(await has(".diff .add"), "diff not shown");
    await shot("review-open");
  });

  await test("gesture: a sideways swipe inside the changed lines scrolls them, not the panels", async () => {
    await b.ev(`document.querySelector(".diff").scrollIntoView({ block: "center" })`);
    const box = await b.ev(`(() => { const r = document.querySelector(".diff").getBoundingClientRect(); return { x: r.left + r.width * 0.8, y: r.top + r.height / 2, w: document.querySelector(".diff").scrollWidth - document.querySelector(".diff").clientWidth }; })()`);
    ok(box.w > 0, "the diff doesn't scroll sideways (no test)");
    await b.swipe({ x: box.x, y: box.y }, { x: box.x - 200, y: box.y + 4 }, { ms: 300 });
    await sleep(400);
    ok(!(await panel()), "a swipe on the changed lines opened a panel");
  });

  await test("review: Discard and Accept both ask first, and Cancel sends nothing", async () => {
    await b.tap(byText(".change button", "Discard"));
    ok(await b.until(`!!document.querySelector("dialog.confirm[open]")`), "no confirm for Discard");
    await shot("confirm-discard");
    await b.tap(byText("dialog[open] button", "Cancel"));
    ok(await b.until(`!document.querySelector("dialog[open]")`), "confirm didn't close");
    await b.tap(byText(".change button", "Accept"));
    ok(await b.until(`!!document.querySelector("dialog.confirm[open]")`), "no confirm for Accept");
    ok(await b.ev(`document.activeElement.textContent === "Cancel"`), "focus isn't on the safe choice");
    await shot("confirm-accept");
    await b.key("Escape", "Escape", 27);
    ok(await b.until(`!document.querySelector("dialog[open]")`), "Escape didn't close");
    ok((await actions("decision")).length === 0, "a decision was sent without an answer");
  });

  await test("review: Accept, confirmed, keeps the change and says so", async () => {
    await b.tap(byText(".change button", "Accept"));
    await b.until(`!!document.querySelector("dialog.confirm[open]")`);
    await b.tap(byText("dialog[open] button", "Accept"));
    ok(await b.until(`!!document.querySelector(".decision.kept")`), "no kept line");
    const sent = await actions("decision");
    ok(sent.length === 1 && sent[0].accept === true && sent[0].transaction_id === "tx1", JSON.stringify(sent));
    ok(await b.until(`document.querySelector(".change h2")?.textContent === "Gate in the harbour hedge"`), "the next change didn't show");
    await shot("accepted");
  });

  await test("review: Ask for changes points the next message at the change", async () => {
    await b.tap(byText(".change button", "Ask for changes"));
    ok(await b.until(`document.activeElement?.id === "message"`), "message box not focused");
    ok(await b.ev(`document.querySelector(".context-chip.change .context-text").textContent.includes("Gate in the harbour hedge")`), "no change chip");
    ok(await b.ev(`document.querySelector("#message").placeholder === "What should change?"`), "placeholder");
    await shot("ask");
    await b.type("Make the gate oak, not iron");
    await b.tap(el(".round.send"));
    ok(await b.until(`!document.querySelector(".context-chip")`), "the chip stayed");
    const sent = await actions("prompt");
    ok(sent.some((a) => a.text === "Make the gate oak, not iron"), JSON.stringify(sent));
  });

  await test("chat: the reply streams into one message, pinned to the bottom, with a caret", async () => {
    ok(await b.until(`!!document.querySelector(".msg.reply.streaming")`, 6000), "no streaming reply");
    const first = await b.ev(`(window.__node = [...document.querySelectorAll(".msg.reply")].pop(), window.__node.textContent.length)`);
    await sleep(900);
    const grown = await b.ev(`(() => { const n = [...document.querySelectorAll(".msg.reply")].pop(); return { same: n === window.__node, length: n.textContent.length }; })()`);
    ok(grown.same, "the streaming message was rebuilt");
    ok(grown.length > first, "the reply didn't grow");
    const gap = await b.ev(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight; })()`);
    ok(gap < 80, `not pinned to the bottom (${gap}px away)`);
    ok(await has(".round.stop") && !(await has(".round.send")), "Stop doesn't take Send's place while working");
    await shot("streaming");
  });

  await test("chat: Stop ends the turn", async () => {
    await b.tap(el(".round.stop"));
    ok(await b.until(`!document.querySelector(".msg.reply.streaming")`, 5000), "still streaming");
    ok((await actions("cancel")).length === 1, "no cancel reached the host");
    ok(await b.until(`!document.querySelector(".round.stop") || document.querySelector(".round.stop").hidden`), "Stop still shown");
  });

  await test("chat: a double tap on Send sends once", async () => {
    await b.ev(`document.querySelector("#message").focus()`);
    await b.type("Only once, please");
    await b.ev(`(() => { const s = document.querySelector(".round.send"); s.click(); s.click(); document.querySelector(".composer").requestSubmit(); })()`);
    await sleep(1200);
    const sent = (await actions("prompt")).filter((a) => a.text === "Only once, please");
    ok(sent.length === 1, `sent ${sent.length} times`);
    ok(await b.ev(`document.querySelector("#message").value === ""`), "draft not cleared");
    await b.until(`!document.querySelector(".msg.reply.streaming")`, 12000);
    await b.ev(`document.activeElement.blur()`);
  });

  await test("review: Discard, confirmed, drops the change", async () => {
    await b.tap(byText(".change button", "Discard"));
    await b.until(`!!document.querySelector("dialog.confirm[open]")`);
    await b.tap(byText("dialog[open] button", "Discard"));
    ok(await b.until(`!document.querySelector(".change")`), "card stayed");
    const sent = (await actions("decision")).filter((a) => a.transaction_id === "tx2");
    ok(sent.length === 1 && sent[0].accept === false, JSON.stringify(sent));
  });

  await test("to-do: Go starts it", async () => {
    await b.tap(byText(".todo button", "Go"));
    ok(await b.until(`!document.querySelector(".todo")`), "to-do stayed");
    ok((await actions("todo_go")).length === 1, "no todo_go");
  });

  await test("Rule Zero: the stop card must be read, then the transcript keeps it", async () => {
    const text = "Stopped by project policy: generating audio with an AI service breaks Rule Zero. Use Surge XT or SuperCollider instead.";
    await ctl("publish", { events: [{ kind: "message", level: "warn", text }] });
    ok(await b.until(`!!document.querySelector(".stop-card[role=alert]")`), "no stop card");
    ok(await b.until(`window.__ui.shown(document.querySelector(".decision.policy"))`, 3000), "no short line in the transcript while the card shows");
    await a11y("stop card");
    await shot("rule-zero");
    await b.tap(byText(".stop-card button", "I've read it"));
    ok(await b.until(`!document.querySelector(".stop-card")`), "card stayed");
    ok(await b.until(`[...document.querySelectorAll(".notice-line.policy")].some((n) => n.textContent.includes("Surge XT"))`), "full notice not in the transcript");
  });

  // --- The panels ---------------------------------------------------------------------
  await test("gesture: a swipe from the very edge is left to the system (iOS back)", async () => {
    await closePanel();
    await b.swipe({ x: 4, y: MID }, { x: Math.round(W * 0.7), y: MID + 6 }, { ms: 260, steps: 10 });
    await sleep(300);
    ok(!(await panel()), "an edge swipe opened the drawer");
    await b.swipe({ x: W - 4, y: MID }, { x: Math.round(W * 0.3), y: MID + 6 }, { ms: 260, steps: 10 });
    await sleep(300);
    ok(!(await panel()), "an edge swipe opened the assets");
  });

  await test("gesture: a swipe from inside the chat follows the finger and opens the chats", async () => {
    await closePanel();
    await b.swipe({ x: 44, y: MID }, { x: Math.round(W * 0.35) + 40, y: MID + 6 }, { ms: 300, steps: 10, lift: false });
    const mid = await b.ev(`(() => { const d = document.querySelector("#drawer").getBoundingClientRect(); const s = document.querySelector(".stage").getBoundingClientRect(); return { right: d.right, stage: s.left, dragging: document.querySelector("#app").classList.contains("dragging") }; })()`);
    ok(mid.dragging, "not dragging under the finger");
    ok(Math.abs(mid.right - (W * 0.35 - 4)) < 24, `the drawer isn't under the finger (its edge at ${Math.round(mid.right)}, finger moved ${Math.round(W * 0.35 - 4)})`);
    ok(Math.abs(mid.stage - mid.right) < 2, `the chat doesn't move with it (${Math.round(mid.stage)} vs ${Math.round(mid.right)})`);
    await shot("drawer-dragging");
    // On to more than half the drawer, slowly: it opens.
    await b.swipe({ x: Math.round(W * 0.35) + 40, y: MID + 6 }, { x: Math.round(W * 0.85), y: MID + 8 }, { ms: 500, steps: 10 });
    ok(await b.until(`document.querySelector("#app").dataset.panel === "drawer"`, 3000), "the drawer didn't open");
    await settled();
    ok(await b.ev(`!document.querySelector("#drawer").inert && document.querySelector(".stage").inert`), "focus isn't kept in the drawer");
  });

  await test("drawer: chats with their agents, search and the current chat", async () => {
    ok(await b.until(`document.querySelectorAll("#drawer .chat-row").length >= 4`), "chats missing");
    ok(await b.ev(`document.querySelectorAll("#drawer .chat-row .provider svg").length >= 4`), "no agent icon per chat");
    ok(await b.ev(`!!document.querySelector("#drawer .chat-row.current[aria-current=true]")`), "the current chat isn't marked");
    await inject();
    none(await ui("names()"), "drawer controls without a name");
    none(await ui("targets(44)"), "drawer targets under 44 px");
    none(await ui("contrast()"), "drawer text under 4.5:1");
    await shot("drawer");
    await b.tap(el("#chat-search"));
    await b.type("creak");
    ok(await b.until(`document.querySelectorAll("#drawer .chat-row").length === 1`), "search didn't narrow the list");
    ok(await b.ev(`document.querySelector("#drawer .chat-row .row-title").textContent === "A creak for the harbour gate"`), "wrong chat found");
    await b.ev(`(() => { const s = document.querySelector("#chat-search"); s.value = ""; s.dispatchEvent(new Event("input")); s.blur(); })()`);
    ok(await b.until(`document.querySelectorAll("#drawer .chat-row").length >= 4`), "clearing the search didn't bring the chats back");
  });

  await test("drawer: the project switcher lists the projects with what waits", async () => {
    await b.tap(el("#drawer .project-switch"));
    ok(await b.until(`!document.querySelector("#project-list").hidden && document.querySelectorAll("#project-list .row:not(.all-projects)").length === 2`), "no project list");
    const sub = await b.ev(`document.querySelector("#project-list .row-sub").textContent`);
    ok(/Awake|Open on your Mac|Working|waits/.test(sub), `subline: ${sub}`);
    ok(await b.ev(`!!document.querySelector("#project-list .all-projects")`), "no way to all projects");
    ok(await b.ev(`document.querySelector("#project-list .row").getAttribute("aria-current") === "true"`), "the current project isn't marked");
    await shot("drawer-projects");
    await b.tap(el("#drawer .project-switch"));
  });

  await test("drawer: a swipe left closes it and focus comes back", async () => {
    await b.swipe({ x: Math.round(W * 0.7), y: MID }, { x: Math.round(W * 0.15), y: MID - 6 }, { ms: 220, steps: 8 });
    ok(await b.until(`!document.querySelector("#app").dataset.panel`, 3000), "the drawer stayed");
    await settled();
    ok(await b.ev(`document.querySelector("#drawer").inert && !document.querySelector(".stage").inert`), "the chat is still shut off");
  });

  await test("drawer: the button, a tap outside, Escape and Back all close it", async () => {
    await b.tap(byText(".topbar button", "Chats"));
    ok(await b.until(`document.querySelector("#app").dataset.panel === "drawer"`), "the button didn't open it");
    await settled();
    // Outside: the strip of dimmed chat beside the drawer.
    await b.tapAt(W - 12, MID);
    ok(await b.until(`!document.querySelector("#app").dataset.panel`, 3000), "a tap outside didn't close it");
    await settled();
    ok(await b.ev(`document.activeElement?.getAttribute("aria-label") === "Chats"`), "focus didn't return to the Chats button");
    await b.tap(byText(".topbar button", "Chats"));
    await b.until(`document.querySelector("#app").dataset.panel === "drawer"`);
    await settled();
    await b.key("Escape", "Escape", 27);
    ok(await b.until(`!document.querySelector("#app").dataset.panel`, 3000), "Escape didn't close it");
    await settled();
    await b.tap(byText(".topbar button", "Chats"));
    await b.until(`document.querySelector("#app").dataset.panel === "drawer"`);
    await settled();
    await b.ev(`history.back()`);
    ok(await b.until(`!document.querySelector("#app").dataset.panel`, 3000), "Back didn't close it");
    await settled();
    ok(await b.ev(`location.hash.startsWith("#p=")`), "Back left the project");
  });

  await test("gesture: a slow short drag springs back, a quick flick of the same length opens", async () => {
    const from = Math.round(W * 0.3);
    await b.swipe({ x: from, y: MID }, { x: from + Math.round(W * 0.2), y: MID }, { ms: 900, steps: 12 });
    await sleep(400);
    ok(!(await panel()), "a slow drag under half way opened the drawer");
    await settled();
    await b.swipe({ x: from, y: MID }, { x: from + Math.round(W * 0.2), y: MID }, { ms: 60, steps: 3 });
    ok(await b.until(`document.querySelector("#app").dataset.panel === "drawer"`, 3000), "a flick didn't open the drawer");
    await closePanel();
  });

  await test("gesture: scrolling the chat never opens a panel", async () => {
    await b.ev(`document.querySelector("#chat").scrollTop = 1e6`);
    await sleep(200);
    const top = await b.ev(`document.querySelector("#chat").scrollTop`);
    // Mostly up and down, with a sideways drift a thumb makes.
    await b.swipe({ x: Math.round(W * 0.5), y: Math.round(device.height * 0.3) }, { x: Math.round(W * 0.5) + 45, y: Math.round(device.height * 0.75) }, { ms: 300, steps: 12 });
    await sleep(500);
    ok(!(await panel()), "a scroll opened a panel");
    const moved = await b.ev(`document.querySelector("#chat").scrollTop`);
    ok(moved < top - 50, `the chat didn't scroll (${top} → ${moved})`);
    await b.swipe({ x: Math.round(W * 0.6), y: Math.round(device.height * 0.7) }, { x: Math.round(W * 0.6) - 40, y: Math.round(device.height * 0.3) }, { ms: 300, steps: 12 });
    await sleep(500);
    ok(!(await panel()), "a scroll opened the assets");
    await b.ev(`document.querySelector("#chat").scrollTop = 1e6`);
  });

  await test("gesture: a swipe left on the chat opens the assets, newest first", async () => {
    await b.swipe({ x: W - 40, y: MID }, { x: Math.round(W * 0.2), y: MID + 6 }, { ms: 260, steps: 10 });
    ok(await b.until(`document.querySelector("#app").dataset.panel === "assets"`, 3000), "the assets didn't open");
    ok(await b.until(`document.querySelectorAll("#assets .asset-row").length === ${ASSETS}`, 6000), "not every asset");
    const names = await b.ev(`[...document.querySelectorAll("#assets .asset-row .row-title")].map((n) => n.textContent)`);
    ok(names[0] === "gate_creak.wav" && names[1] === "bench.blend", `order: ${names.join(", ")}`);
    ok(await b.until(`[...document.querySelectorAll("#assets .thumb img")].length === 4 && [...document.querySelectorAll("#assets .thumb img")].every((i) => i.complete && i.naturalWidth > 0)`, 6000), "thumbnails didn't load");
    ok(await b.until(`!!document.querySelector("#assets .thumb.sound svg rect")`, 6000), "no waveform for the sound");
    ok(await b.ev(`document.querySelector("#assets .asset-row[data-key] .parts")?.textContent === "+2"`) || await b.ev(`[...document.querySelectorAll("#assets .parts")].some((p) => p.textContent === "+2")`), "the model's export and render aren't folded under it");
    await settled();
    await inject();
    none(await ui("names()"), "assets controls without a name");
    none(await ui("targets(44)"), "assets targets under 44 px");
    none(await ui("contrast()"), "assets text under 4.5:1");
    none(await ui("overflow()"), "assets sideways overflow");
    await shot("assets");
  });

  await test("assets: the filter row scrolls and filters without closing the panel", async () => {
    await b.tap(byText("#assets .filter", "Sounds"));
    ok(await b.until(`document.querySelectorAll("#assets .asset-row").length === 1`), "Sounds didn't filter");
    const box = await b.ev(`(() => { const r = document.querySelector("#assets .filters").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
    await b.swipe({ x: box.x, y: box.y }, { x: box.x + 160, y: box.y }, { ms: 250, steps: 8 });
    await sleep(300);
    // The row may be at its start (nothing to scroll): then the swipe closes; reopen.
    if (!(await panel())) await b.tap(byText(".topbar button", "Assets"));
    await b.until(`document.querySelector("#app").dataset.panel === "assets"`, 3000);
    await b.tap(byText("#assets .filter", "All"));
    ok(await b.until(`document.querySelectorAll("#assets .asset-row").length === ${ASSETS}`), "All didn't come back");
  });

  const V = "dialog.viewer[open]";
  const openAsset = async (name) => {
    await b.tap(`[...document.querySelectorAll("#assets .asset-row")].find((r) => r.textContent.includes(${JSON.stringify(name)}))`);
    ok(await b.until(`!!document.querySelector(${JSON.stringify(V)})`), `${name} didn't open`);
    await sleep(350);
  };
  const closeAsset = async () => {
    await b.tap(byText(`${V} button`, "Back to assets"));
    ok(await b.until(`!document.querySelector("dialog[open]")`), "the viewer didn't close");
    ok(await panel() === "assets", "the assets panel closed with the viewer");
  };
  const stageBox = () => b.ev(`(() => { const r = document.querySelector(${JSON.stringify(`${V} .viewer-stage`)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
  const camera = async () => {
    const text = await b.ev(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.camera`);
    const [p, t] = text.split(";").map((part) => part.split(",").map(Number));
    return { p, t, d: Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]) };
  };
  const far = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);

  await test("3D: a model opens in a viewer that loads three.js only then", async () => {
    ok(!(await b.ev(`performance.getEntriesByType("resource").some((e) => e.name.includes("/vendor/"))`)), "three.js was fetched before any model was opened");
    await openAsset("bench.blend");
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .model-host`)})?.dataset.state === "ready"`, 20000), `the model never drew: ${await b.ev(`document.querySelector(${JSON.stringify(`${V} .viewer-status`)})?.textContent`)}`);
    ok(await b.ev(`performance.getEntriesByType("resource").some((e) => e.name.endsWith("/vendor/three-viewer.min.js"))`), "three.js didn't come from this server's own file");
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.triangles === "12"`), "not the bench's 12 triangles");
    ok(await b.ev(`(() => { const c = document.querySelector(${JSON.stringify(`${V} canvas`)}); return c.width > 100 && c.height > 100; })()`), "no canvas");
    // Something was really drawn: the middle of the canvas isn't the empty background.
    ok(await b.until(`(() => { const c = document.querySelector(${JSON.stringify(`${V} canvas`)}); const t = document.createElement("canvas"); t.width = 8; t.height = 8; t.getContext("2d").drawImage(c, c.width / 2 - 4, c.height / 2 - 4, 8, 8, 0, 0, 8, 8); const d = t.getContext("2d").getImageData(0, 0, 8, 8).data; return d[3] > 0 && d[0] + d[1] + d[2] > 60; })()`, 4000), "the model isn't on the canvas");
    await inject();
    none(await ui("names()"), "viewer controls without a name");
    none(await ui("targets(44)"), "viewer targets under 44 px");
    none(await ui("overflow()"), "viewer sideways overflow");
    await shot("viewer-3d");
  });

  await test("3D gestures: one finger orbits, a pinch zooms, two fingers pan, a double tap resets", async () => {
    // The parts strip has taken its place: the stage is the size it stays.
    await b.until(`document.querySelectorAll(${JSON.stringify(`${V} .part-chip`)}).length === 3`, 5000);
    // …and the model has been fitted to it (a software renderer can take a moment).
    let home = await camera();
    for (let i = 0; i < 20; i += 1) {
      await sleep(250);
      const next = await camera();
      const still = far(next.p, home.p) < 1e-6;
      home = next;
      if (still) break;
    }
    const box = await stageBox();
    await b.swipe({ x: box.cx - 60, y: box.cy }, { x: box.cx + 70, y: box.cy + 30 }, { ms: 260, steps: 10 });
    await sleep(500);
    const turned = await camera();
    ok(far(turned.p, home.p) > 0.2, "one finger didn't orbit");
    ok(far(turned.t, home.t) < 0.01 && Math.abs(turned.d - home.d) < home.d * 0.02, "orbiting moved the target or the distance");
    ok(!(await b.ev(`!document.querySelector("dialog[open]")`)) && await panel() === "assets", "the drag reached the panels behind");
    // Pinch out: closer.
    await b.twoFingers({ x: box.cx - 30, y: box.cy }, { x: box.cx + 30, y: box.cy }, { x: box.cx - 110, y: box.cy }, { x: box.cx + 110, y: box.cy });
    await sleep(500);
    const closer = await camera();
    ok(closer.d < turned.d * 0.8, `a pinch out didn't zoom in (${turned.d.toFixed(2)} → ${closer.d.toFixed(2)})`);
    // Two fingers the same way: the view moves.
    await b.twoFingers({ x: box.cx - 40, y: box.cy }, { x: box.cx + 40, y: box.cy }, { x: box.cx - 40, y: box.cy + 90 }, { x: box.cx + 40, y: box.cy + 90 });
    await sleep(500);
    const moved = await camera();
    ok(far(moved.t, closer.t) > 0.05, "two fingers didn't pan");
    await shot("viewer-3d-turned");
    await b.doubleTapAt(box.cx, box.cy);
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.resets === "1"`, 2000), "a double tap didn't reset");
    await sleep(700);
    const back = await camera();
    const fitted = (await b.ev(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.home`)).split(";").map((part) => part.split(",").map(Number));
    ok(far(back.p, fitted[0]) < 0.05 && far(back.t, fitted[1]) < 0.05, `the view didn't come back (${back.p} for ${fitted[0]})`);
    // One tap alone does nothing.
    await b.tapAt(box.cx, box.cy);
    await sleep(500);
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.resets === "1"`), "a single tap reset the view");
  });

  await test("3D: wireframe, and the animation plays, pauses and scrubs", async () => {
    await b.tap(byText(`${V} .tool`, "Wireframe"));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.wire === "on"`), "no wireframe");
    ok(await b.ev(`${byText(`${V} .tool`, "Wireframe")}.getAttribute("aria-pressed") === "true"`), "the toggle doesn't say it is on");
    await b.tap(byText(`${V} .tool`, "Wireframe"));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .model-host`)}).dataset.wire === "off"`), "wireframe stayed");
    ok(await has(`${V} .anim-bar`), "no animation bar for a model with a clip");
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .anim-bar`)}).dataset.playing !== "true"`), "the animation started by itself");
    await b.tap(el(`${V} .anim-bar .play`));
    ok(await b.until(`Number(document.querySelector(${JSON.stringify(`${V} .scrub`)}).value) > 40`, 4000), "the animation didn't play");
    await b.tap(el(`${V} .anim-bar .play`));
    const at = await b.ev(`document.querySelector(${JSON.stringify(`${V} .scrub`)}).value`);
    await sleep(400);
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .scrub`)}).value`) === at, "it didn't pause");
    await b.ev(`(() => { const s = document.querySelector(${JSON.stringify(`${V} .scrub`)}); s.value = "500"; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .anim-time`)}).textContent.startsWith("0:01.0")`, 2000), `scrubbing didn't seek: ${await b.ev(`document.querySelector(${JSON.stringify(`${V} .anim-time`)}).textContent`)}`);
  });

  await test("details sheet: drags up with source, tool, recipe, origin and the changes that touched it", async () => {
    const sheetTop = () => b.ev(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).getBoundingClientRect().top`);
    ok(await b.until(`document.querySelectorAll(${JSON.stringify(`${V} .part-chip`)}).length === 3`, 5000), "the parts strip doesn't list the model, its export and its render");
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).dataset.stop === "peek"`), "the sheet doesn't start as a peek");
    const grip = await b.ev(`(() => { const r = document.querySelector(${JSON.stringify(`${V} .sheet-grip`)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 12 }; })()`);
    const before = await sheetTop();
    // Held half way: it follows the finger.
    await b.swipe(grip, { x: grip.x, y: grip.y - 180 }, { ms: 400, steps: 10, lift: false });
    const during = await sheetTop();
    ok(Math.abs((before - during) - 180) < 30, `the sheet isn't under the finger (${Math.round(before - during)} for 180)`);
    await b.lift();
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).dataset.stop === "half"`, 2000), "it didn't settle at half");
    await sleep(300);
    // At half the model is still to be looked at: the stage is the room above the sheet.
    const roomNow = `(() => { const s = document.querySelector(${JSON.stringify(`${V} .viewer-stage`)}).getBoundingClientRect(); const d = document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).getBoundingClientRect(); return { gap: Math.abs(s.bottom - d.top), height: s.height }; })()`;
    // (The sheet may still be settling on a slow machine.)
    await b.until(`${roomNow}.gap < 4`, 2000);
    const room = await b.ev(roomNow);
    ok(room.gap < 4 && room.height > 120, `the model is under the sheet (stage ends ${Math.round(room.gap)} px from it, ${Math.round(room.height)} px high)`);
    const facts = await b.ev(`[...document.querySelectorAll(${JSON.stringify(`${V} .fact`)})].map((f) => f.textContent)`);
    for (const word of ["KindModel", "ToolBlender", "OriginMade with a tool here", "Reciperecipes/bench.toml", "Sourceart/models/bench.blend", "12 triangles"]) {
      ok(facts.some((f) => f.includes(word)), `no ${word} in: ${facts.join(" | ")}`);
    }
    ok(await b.ev(`[...document.querySelectorAll(${JSON.stringify(`${V} .touched li`)})].some((l) => l.textContent.includes("A bench for the quay") && l.textContent.includes("Kept"))`), "the change that made it isn't listed");
    await inject();
    none(await ui("names()"), "details controls without a name");
    none(await ui("targets(44)"), "details targets under 44 px");
    none(await ui("contrast()"), "details text under 4.5:1");
    await shot("viewer-details");
    // A flick up: all the way; the grip's tap steps round to the peek.
    const top = await sheetTop();
    await b.swipe({ x: grip.x, y: top + 12 }, { x: grip.x, y: top - 70 }, { ms: 90, steps: 4 });
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).dataset.stop === "full"`, 2000), "a flick didn't take it up");
    await sleep(300);
    await b.tap(el(`${V} .sheet-grip`));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).dataset.stop === "peek"`, 2000), "a tap on the handle didn't bring it down");
    await sleep(300);
    // The strip switches what the stage shows: the render is a picture.
    await b.tap(byText(`${V} .part-chip`, "bench_render.png"));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .viewer-stage`)}).dataset.shows === "image" && document.querySelector(${JSON.stringify(`${V} .zoom-box`)})?.dataset.ready === "true"`, 5000), "the render didn't show");
    ok(await b.ev(`!document.querySelector(${JSON.stringify(`${V} canvas:not(.zoom-canvas)`)})`), "the 3D canvas wasn't put away");
    await closeAsset();
  });

  await test("3D: a .gltf loads its own buffer and texture through the assets API", async () => {
    await openAsset("crate.gltf");
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .model-host`)})?.dataset.state === "ready"`, 20000), `the crate never drew: ${await b.ev(`document.querySelector(${JSON.stringify(`${V} .viewer-status`)})?.textContent`)}`);
    const got = await b.ev(`performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("/model/"))`);
    ok(got.some((n) => n.endsWith("/model/crate.bin")) && got.some((n) => n.endsWith("/model/textures/crate_wood.png")), `fetched: ${got.join(", ")}`);
    ok(!(await has(`${V} .anim-bar`)), "an animation bar with no animation");
    await closeAsset();
  });

  await test("image: pinch to zoom, drag, double tap, and single channels", async () => {
    await openAsset("bricks.png");
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .zoom-box`)})?.dataset.ready === "true"`, 5000), "the picture didn't load");
    const box = await stageBox();
    const zoom = () => b.ev(`Number(document.querySelector(${JSON.stringify(`${V} .zoom-box`)}).dataset.zoom)`);
    ok(await zoom() === 1, "not fitted to begin with");
    await b.twoFingers({ x: box.cx - 30, y: box.cy }, { x: box.cx + 30, y: box.cy }, { x: box.cx - 120, y: box.cy }, { x: box.cx + 120, y: box.cy });
    await sleep(300);
    const zoomed = await zoom();
    ok(zoomed > 2.5, `a pinch didn't zoom (${zoomed})`);
    await b.swipe({ x: box.cx, y: box.cy }, { x: box.cx + 60, y: box.cy }, { ms: 200, steps: 8 });
    await sleep(300);
    ok((await b.ev(`document.querySelector(${JSON.stringify(`${V} .zoom-box`)}).dataset.pan`)) !== "0,0", "a drag didn't move the zoomed picture");
    ok(!!(await b.ev(`!!document.querySelector(${JSON.stringify(V)})`)) && await panel() === "assets", "the drag reached the panels behind");
    await shot("viewer-image-zoomed");
    await b.doubleTapAt(box.cx, box.cy);
    ok(await b.until(`Number(document.querySelector(${JSON.stringify(`${V} .zoom-box`)}).dataset.zoom) === 1`, 2000), "a double tap didn't fit it again");
    await b.doubleTapAt(box.cx, box.cy);
    ok(await b.until(`Number(document.querySelector(${JSON.stringify(`${V} .zoom-box`)}).dataset.zoom) === 2.5`, 2000), "a double tap didn't zoom in");
    await b.doubleTapAt(box.cx, box.cy);
    await sleep(300);
    // The red channel alone: grey, as bright as the red was.
    await b.tap(el(`${V} .channel[data-channel="r"]`));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .zoom-box`)}).dataset.channel === "r" && !document.querySelector(${JSON.stringify(`${V} .zoom-canvas`)}).hidden`), "the red channel didn't show");
    const pixel = await b.ev(`[...document.querySelector(${JSON.stringify(`${V} .zoom-canvas`)}).getContext("2d").getImageData(10, 20, 1, 1).data]`);
    ok(pixel[0] === pixel[1] && pixel[1] === pixel[2] && pixel[0] >= 110, `not grey from red: ${pixel}`);
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .channel[data-channel="a"]`)}).hidden`), "an alpha channel offered for a picture with none");
    await shot("viewer-image-channel");
    await b.tap(el(`${V} .channel[data-channel="rgb"]`));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .zoom-canvas`)}).hidden`), "RGB didn't come back");
    // A generative add-on's picture says so, as on the desktop.
    await b.tap(el(`${V} .sheet-grip`));
    ok(await b.until(`!!document.querySelector(${JSON.stringify(`${V} .generative-label`)})`, 4000), "no Generative label");
    ok(await b.ev(`[...document.querySelectorAll(${JSON.stringify(`${V} .fact`)})].some((f) => f.textContent.includes("Made with your own tool") && f.textContent.includes("Generative"))`), "the origin doesn't carry it");
    await shot("viewer-generative");
    await closeAsset();
  });

  await test("sound: a waveform and Play, never by itself; Ask about this puts it in the message", async () => {
    await openAsset("gate_creak.wav");
    ok(await b.until(`document.querySelectorAll(${JSON.stringify(`${V} .sound-wave svg rect`)}).length > 40`, 5000), "no waveform");
    ok(await b.ev(`(() => { const a = document.querySelector(${JSON.stringify(`${V} audio`)}); return a.paused && !a.autoplay && a.preload === "none" && !a.controls; })()`), "the sound may start by itself");
    await sleep(600);
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} audio`)}).paused && document.querySelector(${JSON.stringify(`${V} .viewer-stage`)}).dataset.playing === "false"`), "it started by itself");
    ok(await b.ev(`document.querySelector(${JSON.stringify(`${V} .play`)}).getAttribute("aria-label") === "Play gate_creak.wav"`), "Play isn't named");
    await b.ev(`document.querySelector(${JSON.stringify(`${V} audio`)}).muted = true`);
    await b.tap(el(`${V} .play`));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} .viewer-stage`)}).dataset.playing === "true"`, 4000), "Play didn't play");
    await b.tap(el(`${V} .play`));
    ok(await b.until(`document.querySelector(${JSON.stringify(`${V} audio`)}).paused`, 2000), "it didn't pause");
    await shot("viewer-sound");
    await b.tap(el(`${V} .sheet-grip`));
    await b.until(`document.querySelector(${JSON.stringify(`${V} .details-sheet`)}).dataset.stop === "half"`, 2000);
    await sleep(300);
    await b.tap(byText(`${V} button`, "Ask about this"));
    ok(await b.until(`!document.querySelector("dialog[open]") && !document.querySelector("#app").dataset.panel`, 4000), "the viewer or panel stayed");
    ok(await b.until(`document.activeElement?.id === "message"`), "message box not focused");
    ok(await b.ev(`document.querySelector(".context-chip.asset .context-text").textContent === "gate_creak.wav"`), "no asset chip");
    await b.type("Make it creak a little longer");
    await settled();
    await shot("composer-chips");
    await b.tap(el(".round.send"));
    ok(await b.until(`!document.querySelector(".context-chip")`), "the chip stayed after sending");
    const sent = (await actions("prompt")).filter((a) => a.text.startsWith("Make it creak"));
    ok(sent.length === 1 && sent[0].text.endsWith("About: audio/gate_creak.wav"), JSON.stringify(sent));
    await b.ev(`document.activeElement.blur()`);
    await b.until(`!document.querySelector(".msg.reply.streaming")`, 12000);
  });

  await test("motion: the panel settles in 200 ms or less, and jumps under reduced motion", async () => {
    await b.ev(`window.__settle = []; new MutationObserver(() => { const a = document.querySelector("#app"); if (a.classList.contains("settling")) window.__settle.push(a.style.getPropertyValue("--settle")); }).observe(document.querySelector("#app"), { attributes: true, attributeFilter: ["class"] })`);
    await b.tap(byText(".topbar button", "Assets"));
    ok(await b.until(`document.querySelector("#app").dataset.panel === "assets"`), "didn't open");
    await settled();
    const times = await b.ev(`window.__settle`);
    if (motion === "reduce") ok(times.length === 0, `animated under reduced motion: ${times}`);
    else ok(times.length > 0 && times.every((t) => parseFloat(t) > 0 && parseFloat(t) <= 200), `settle times ${times}`);
    await closePanel();
  });

  const LAMPS = "20261130-081500-a1b2c3";
  const MAIN = "20261201-090000-c1c1c1";
  const asks = () => b.ev(`[...document.querySelectorAll(".msg.you .ask")].map((n) => n.textContent)`);
  const openChats = async () => {
    await closePanel();
    await b.tap(byText(".topbar button", "Chats"));
    ok(await b.until(`document.querySelector("#app").dataset.panel === "drawer"`), "the drawer didn't open");
    await settled();
  };
  const pickChat = async (id) => {
    await openChats();
    await b.tap(el(`#drawer .chat-row[data-chat="${id}"]`));
    ok(await b.until(`document.querySelector("#app").dataset.chat === ${JSON.stringify(id)} && !document.querySelector("#app").dataset.panel`, 4000), "the chat didn't open");
    await settled();
  };

  await test("chats: one that moved on at the Mac shows a dot, and opens with its turns", async () => {
    await openChats();
    await b.until(`document.querySelectorAll("#drawer .chat-row").length >= 4`);
    await sleep(300);
    ok(!(await b.ev(`!!document.querySelector("#drawer .chat-row.unread")`)), "a dot before anything happened");
    await closePanel();
    await ctl("touch_chat", { chat_id: LAMPS });
    await openChats();
    ok(await b.until(`!!document.querySelector("#drawer .chat-row.unread .unread-dot")`, 4000), "no unread dot");
    await settled();
    await shot("drawer-unread");
    await b.tap(el("#drawer .chat-row.unread"));
    ok(await b.until(`document.querySelector(".topbar h1").textContent === "Lamp posts along the quay"`, 4000), "title");
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent.includes("lamp posts"))`, 5000), "its turns didn't show");
    ok(!(await b.ev(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Make the hedge taller")`)), "another chat's turns are mixed in");
    ok(await b.ev(`location.hash.startsWith("#p=")`) && await b.ev(`document.querySelector("#message").placeholder === "Ask Journeyman"`), "it can't be written in like any chat");
    await openChats();
    // (Only this chat's dot: the main chat may have news of its own by now, from a reply
    // an earlier case left streaming.)
    ok(!(await b.ev(`!!document.querySelector(${JSON.stringify(`#drawer .chat-row.unread[data-chat="${LAMPS}"]`)})`)), "the dot stayed after it was read");
    ok(await b.ev(`document.querySelector("#drawer .chat-row.current").dataset.chat === ${JSON.stringify(LAMPS)}`), "the chat on screen isn't the marked one");
    await closePanel();
  });

  await test("sync: a turn the desktop app starts in another chat shows live here, in its own chat", async () => {
    // A reply an earlier case left streaming in the main chat has ended and been seen,
    // so the only news from here on is what this case makes.
    ok(await ctl("idle"), "the scripted host is still replying");
    await pickChat(MAIN);
    await pickChat(LAMPS);
    ok(await b.until(`!document.querySelector(".topbar .nav-dot")`, 3000), "a dot before anything happened");
    // On the lamp posts chat; the app (through the same host) starts a turn in the brick one.
    const BRICKS = "20261126-094200-0a1b2c";
    const tag = { task_id: "desk1", chat_id: BRICKS };
    await ctl("publish", { events: [
      { kind: "task", origin: "chat", title: "Mossier bricks", request: "Make the bricks mossier near the water", state: "working", ...tag },
      { kind: "trail", text: "Opening bricks.kra in Krita", state: "running", ...tag },
      { kind: "message_delta", text: "Adding moss along", new_message: true, ...tag },
    ] });
    // Nothing of it lands in the chat on screen; the Chats button says something is at work.
    ok(await b.until(`!!document.querySelector(".topbar .nav-dot.working")`, 4000), "no sign of work elsewhere on the Chats button");
    ok(!(await asks()).includes("Make the bricks mossier near the water"), "another chat's turn showed in this one");
    ok(!(await has(".tail .working")), "this chat says it is working");
    await openChats();
    ok(await b.until(`document.querySelector(${JSON.stringify(`#drawer .chat-row[data-chat="${BRICKS}"]`)})?.classList.contains("working")`, 4000), "the list doesn't show it working");
    ok(await b.ev(`document.querySelector(${JSON.stringify(`#drawer .chat-row[data-chat="${BRICKS}"] .row-sub`)}).textContent === "Opening bricks.kra in Krita"`), "its step isn't on the row");
    await shot("drawer-working");
    await b.tap(el(`#drawer .chat-row[data-chat="${BRICKS}"]`));
    // Its saved turn, then the live one, streaming.
    ok(await b.until(`document.querySelector("#app").dataset.chat === ${JSON.stringify(BRICKS)}`, 4000), "it didn't open");
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].map((n) => n.textContent).join("|") === "Paint a brick texture for the harbour wall in Krita|Make the bricks mossier near the water"`, 5000), `turns: ${(await asks()).join("|")}`);
    ok(await b.until(`!!document.querySelector(".msg.reply.streaming") && document.querySelector(".msg.reply.streaming").textContent.startsWith("Adding moss along")`, 4000), "the live reply isn't streaming");
    await ctl("publish", { events: [{ kind: "message_delta", text: " the waterline.", ...tag }] });
    ok(await b.until(`document.querySelector(".msg.reply.streaming")?.textContent === "Adding moss along the waterline."`, 4000), "the next words didn't arrive");
    ok(await has(".round.stop"), "no Stop for a chat at work");
    await shot("sync-live-turn");
    // Stop here stops that chat's turn, not the main one.
    await b.tap(el(".round.stop"));
    ok(await b.until(`!document.querySelector(".msg.reply.streaming")`, 4000), "it didn't stop");
    const stops = await actions("cancel");
    ok(stops[stops.length - 1].task_id === "desk1", JSON.stringify(stops[stops.length - 1]));
  });

  await test("sync: a turn that ends in a chat off screen leaves a dot, and a change names its chat", async () => {
    const tag = { task_id: "desk2", chat_id: LAMPS };
    await ctl("publish", { events: [
      { kind: "task", origin: "chat", title: "Warmer lamps", request: "Make the lamp light warmer", state: "working", ...tag },
      { kind: "message_delta", text: "Warmed the light to 2700 K.", new_message: true, ...tag },
      { kind: "done", ok: true, ...tag },
      { kind: "task", origin: "chat", state: "done", ...tag },
    ] });
    ok(await b.until(`!!document.querySelector(".topbar .nav-dot:not(.working)")`, 4000), "no dot on the Chats button");
    await openChats();
    ok(await b.until(`document.querySelector(${JSON.stringify(`#drawer .chat-row[data-chat="${LAMPS}"]`)}).classList.contains("unread")`, 4000), "no dot on the chat that finished");
    await b.tap(el(`#drawer .chat-row[data-chat="${LAMPS}"]`));
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Make the lamp light warmer")`, 5000), "the finished turn isn't in its chat");
    ok(await b.until(`!document.querySelector(".topbar .nav-dot")`, 3000), "the dot stayed once read");
  });

  await test("chats: each chat keeps its own place when you come back to it", async () => {
    await pickChat(MAIN);
    const top = await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = Math.max(0, Math.round((c.scrollHeight - c.clientHeight) / 2)); return c.scrollTop; })()`);
    ok(top > 100, `the main chat is too short to scroll (${top})`);
    await sleep(200);
    await pickChat(LAMPS);
    ok(await b.until(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight < 80; })()`, 3000), "a chat first opened isn't at its latest");
    await pickChat(MAIN);
    await sleep(300);
    const back = await b.ev(`document.querySelector("#chat").scrollTop`);
    ok(Math.abs(back - top) < 4, `came back ${back - top}px from where it was left`);
    await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = c.scrollHeight; })()`);
    await sleep(200);
  });

  await test("chats: a message for another chat while Journeyman works runs beside it", async () => {
    await pickChat(MAIN);
    // The main turn stays at work until this case lets it end.
    await ctl("hold");
    await b.ev(`document.querySelector("#message").focus()`);
    await b.type("Trim the hedge by the gate");
    await b.tap(el(".round.send"));
    ok(await b.until(`!!document.querySelector(".tail .working")`, 4000), "the main turn didn't start");
    await b.ev(`document.activeElement.blur()`);
    await pickChat(LAMPS);
    ok(!(await has(".tail .working")), "the lamp chat says it is working");
    await b.ev(`document.querySelector("#message").focus()`);
    await b.type("Space them evenly");
    await b.tap(el(".round.send"));
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Space them evenly")`, 5000), "the request didn't show in its chat");
    const sent = (await actions("chat_task")).filter((a) => a.text === "Space them evenly");
    ok(sent.length === 1 && sent[0].chat_id === LAMPS, JSON.stringify(sent));
    ok(await b.until(`[...document.querySelectorAll(".msg.reply")].some((n) => n.textContent === "Spaced them evenly and kept the one by the gate.")`, 8000), "its reply didn't arrive");
    await b.ev(`document.activeElement.blur()`);
    await ctl("release");
    ok(await ctl("idle"), "the scripted host is still replying");
    await pickChat(MAIN);
    ok((await asks()).includes("Trim the hedge by the gate") && !(await asks()).includes("Space them evenly"), "the two chats' turns are mixed");
  });

  await test("drawer: New chat starts an empty chat and the next message opens it", async () => {
    // The top bar's own button, without opening anything.
    await closePanel();
    await b.tap(byText(".topbar button", "New chat"));
    ok(await b.until(`document.querySelector("#app").dataset.chat === "new" && !!document.querySelector(".empty-chat .greeting")`, 4000), "the top bar's New chat didn't start one");
    ok(await b.until(`document.activeElement?.id === "message"`, 2000), "the message box isn't ready to type in");
    ok(await b.ev(`document.querySelector(".topbar h1").textContent === "New chat"`), "title");
    await b.ev(`document.activeElement.blur()`);
    await pickChat(MAIN);
    await openChats();
    await b.tap(byText("#drawer button", "New chat"));
    ok(await b.until(`!document.querySelector("#app").dataset.panel && !!document.querySelector(".empty-chat .greeting")`, 4000), "no empty chat");
    ok(await b.ev(`document.querySelectorAll(".log .msg").length === 0`), "the old chat still shows");
    await settled();
    await shot("new-chat");
    await b.ev(`document.querySelector("#message").focus()`);
    await b.type("Plant ivy on the harbour wall");
    await b.tap(el(".round.send"));
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Plant ivy on the harbour wall")`, 6000), "the request didn't show");
    const sent = (await actions("prompt")).filter((a) => a.text === "Plant ivy on the harbour wall");
    ok(sent.length === 1 && sent[0].chat_id === "", JSON.stringify(sent));
    ok(await b.ev(`![...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Make the hedge taller")`), "the old turns came back");
    // It is a chat like the others now: named, listed, and the one on screen.
    ok(await b.until(`/^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/.test(document.querySelector("#app").dataset.chat)`, 4000), `the new chat never got its id: ${await b.ev(`document.querySelector("#app").dataset.chat`)}`);
    ok(await b.until(`document.querySelector(".topbar h1").textContent === "Plant ivy on the harbour wall"`, 5000), `title: ${await b.ev(`document.querySelector(".topbar h1").textContent`)}`);
    await openChats();
    ok(await b.until(`document.querySelector("#drawer .chat-row.current .row-title")?.textContent === "Plant ivy on the harbour wall"`, 4000), "it isn't in the list");
    await closePanel();
    await b.ev(`document.activeElement.blur()`);
    await b.until(`!document.querySelector(".msg.reply.streaming")`, 12000);
  });

  await test("motion: sheets slide, and stand still under reduced motion", async () => {
    await b.tap(byText(".topbar button", "Chats"));
    await b.until(`document.querySelector("#app").dataset.panel === "drawer"`);
    await settled();
    await b.tap(el("#drawer .settings-row"));
    await b.until(`!!document.querySelector("dialog.sheet[open]")`);
    const style = await b.ev(`(() => { const s = getComputedStyle(document.querySelector("dialog.sheet[open]")); return { name: s.animationName, ms: parseFloat(s.animationDuration) * 1000 }; })()`);
    if (motion === "reduce") ok(style.name === "none" || style.ms === 0, `animated under reduced motion: ${JSON.stringify(style)}`);
    else ok(style.name === "rise" && style.ms >= 150 && style.ms <= 250, `sheet animation ${JSON.stringify(style)}`);
  });

  await test("notifications: the switch is labelled and a refusal is explained", async () => {
    ok(await b.until(`!!document.querySelector("dialog[open] #push[role=switch]")`), "no switch");
    await inject();
    none(await ui("names()"), "settings controls without a name");
    none(await ui("contrast()"), "settings text under 4.5:1");
    await shot("settings");
    const disabled = await b.ev(`document.querySelector("#push").disabled`);
    if (!disabled) {
      await b.tap(el("dialog[open] .switch-row"));
      ok(await b.until(`document.querySelector("dialog[open] .group-note[role=status]")?.textContent.trim().length > 0`, 6000), "no status after toggling");
      const state = await b.ev(`({ on: document.querySelector("#push").checked, text: document.querySelector("dialog[open] .group-note[role=status]").textContent })`);
      ok(state.on === state.text.startsWith("On."), `switch and words disagree: ${JSON.stringify(state)}`);
    } else {
      ok(await b.ev(`document.querySelector("dialog[open] .group-note").textContent.length > 0`), "disabled without a reason");
    }
    await b.tap(byText("dialog[open] button", "Done"));
    ok(await b.until(`!document.querySelector("dialog[open]")`), "settings didn't close");
  });

  await test("composer: the model shows the agent in use and says where to change it", async () => {
    ok(await b.ev(`document.querySelector(".picker").getAttribute("aria-label") === "Model: Claude"`), "the picker doesn't name Claude");
    await b.tap(el(".picker"));
    ok(await b.until(`!!document.querySelector("dialog.sheet[open]") && document.querySelector("dialog[open]").textContent.includes("Claude")`), "no model sheet");
    await shot("model");
    await b.tap(byText("dialog[open] button", "Done"));
    ok(await b.until(`!document.querySelector("dialog[open]")`), "the model sheet didn't close");
  });

  await test("long chat: 600 messages render lazily and a new one never moves what you read", async () => {
    const events = [];
    for (let i = 0; i < 300; i += 1) {
      events.push({ kind: "request", text: `Question ${i}: what about the lamp posts along the quay?` });
      events.push({ kind: "message", text: `Answer ${i}. The lamp posts stay at 3 m; I only moved the one blocking the gate.\n\n- kept the light radius\n- kept the colour` });
    }
    // A reply still streaming from an earlier case would take the next message in.
    ok(await ctl("idle"), "the scripted host is still replying");
    await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = c.scrollHeight; })()`);
    await sleep(300);
    await ctl("publish", { events });
    ok(await b.until(`[...document.querySelectorAll(".msg.reply")].some((n) => n.textContent.startsWith("Answer 299"))`, 15000), "the last answer never showed");
    await sleep(500);
    const drawn = await b.ev(`document.querySelectorAll(".log > li").length`);
    ok(drawn <= 70, `${drawn} messages in the page (should be the latest ~60)`);
    const gap = await b.ev(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight; })()`);
    ok(gap < 80, `not at the bottom after the burst (${gap}px away)`);
    const top = await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = 500; window.__first = [...document.querySelectorAll(".log > li.msg")][0]; return window.__first.getBoundingClientRect().top; })()`);
    await b.ev(`document.querySelector("#chat").scrollTop = 300`);
    ok(await b.until(`document.querySelectorAll(".log > li").length > ${drawn}`, 3000), "earlier messages never came in");
    const moved = await b.ev(`window.__first.getBoundingClientRect().top`);
    ok(Math.abs(moved - (top + 200)) < 3, `loading earlier moved the reading position by ${moved - top - 200}px`);
    await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = c.scrollHeight / 2; })()`);
    await sleep(400);
    const before = await b.ev(`(() => { const c = document.querySelector("#chat"); const li = [...document.querySelectorAll(".log > li")].find((n) => n.getBoundingClientRect().top > c.getBoundingClientRect().top); window.__anchor = li; return { top: c.scrollTop, y: li.getBoundingClientRect().top }; })()`);
    await ctl("publish", { events: [{ kind: "message", text: "One more thing arrived." }] });
    const arrived = await b.until(`[...document.querySelectorAll(".msg.reply")].some((n) => n.textContent === "One more thing arrived.")`);
    ok(arrived, `new message missing: ${await b.ev(`JSON.stringify({ li: document.querySelectorAll(".log > li").length, last: [...document.querySelectorAll(".log > li")].pop()?.textContent.slice(0, 40), link: document.querySelector(".link").className, errors: window.__errors })`)}`);
    await sleep(300);
    const after = await b.ev(`({ y: window.__anchor.getBoundingClientRect().top, jump: window.__ui.shown(document.querySelector(".jump")) })`);
    ok(Math.abs(after.y - before.y) < 2, `what you read moved by ${after.y - before.y}px`);
    ok(after.jump, "no jump-to-latest button");
    await shot("long-chat");
    await b.tap(el(".jump"));
    await sleep(1200);
    const end = await b.ev(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight; })()`);
    ok(end < 80, `jump stopped ${end}px short of the latest`);
    await sleep(1500);
    const later = await b.ev(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight; })()`);
    ok(later < 80, `drifted ${later}px up after reaching the latest`);
  });

  await test("keyboard: with the keyboard up the composer stays above it and the chat stays pinned", async () => {
    const gapOf = `(() => { const c = document.querySelector("#chat"); return Math.round(c.scrollHeight - c.scrollTop - c.clientHeight); })()`;
    const atStart = await b.ev(gapOf);
    await b.tap(el("#message"));
    const afterTap = await b.ev(gapOf);
    await b.emulate(device, { scheme, motion, height: device.height - 336 });
    await sleep(500);
    const where = await b.ev(`(() => { const c = document.querySelector(".composer").getBoundingClientRect(); const chat = document.querySelector("#chat"); return { bottom: c.bottom, height: innerHeight, focused: document.activeElement.id, gap: chat.scrollHeight - chat.scrollTop - chat.clientHeight }; })()`);
    ok(where.bottom <= where.height + 1, `composer below the fold (${where.bottom} > ${where.height})`);
    ok(where.focused === "message", "focus lost");
    ok(where.gap < 80, `chat not pinned after the resize (${where.gap}px; ${atStart} before, ${afterTap} after the tap)`);
    await shot("keyboard");
    await b.emulate(device, { scheme, motion });
    await b.ev(`document.activeElement.blur()`);
  });

  await test("safe area: the bars and panels clear the notch and the home indicator", async () => {
    try {
      await b.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
    } catch (error) {
      cases.push({ name: "safe area: (skipped, this Chrome can't emulate insets)", ok: true, skipped: true });
      return;
    }
    await sleep(300);
    const pads = await b.ev(`({ top: parseFloat(getComputedStyle(document.querySelector(".topbar")).paddingTop), bottom: parseFloat(getComputedStyle(document.querySelector(".composer")).paddingBottom), drawer: parseFloat(getComputedStyle(document.querySelector("#drawer")).paddingTop) })`);
    ok(pads.top >= device.insets.top, `top bar padding ${pads.top} < ${device.insets.top}`);
    ok(pads.bottom >= device.insets.bottom, `composer padding ${pads.bottom} < ${device.insets.bottom}`);
    ok(pads.drawer >= device.insets.top, `drawer padding ${pads.drawer} < ${device.insets.top}`);
    await shot("safe-area");
    await b.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  await test("offline: the server goes away, the chat says it is reconnecting, then comes back", async () => {
    await ctl("stop_web");
    ok(await b.until(`!!document.querySelector(".link.asleep")`, 10000), "never said offline");
    ok(await b.until(`!document.querySelector(".banner").hidden && document.querySelector(".banner").textContent.includes("Can't reach your Mac")`), "no banner");
    ok(await b.ev(`!!${byText(".banner button", "Retry")}`), "no Retry");
    ok(await b.ev(`document.querySelector("#message").placeholder.startsWith("Write now")`), "placeholder didn't change");
    await shot("reconnecting");
    await ctl("start_web");
    ok(await b.until(`!!document.querySelector(".link.live")`, 30000), "never came back");
    ok(await b.until(`document.querySelector(".banner").hidden`), "the banner stayed");
  });

  // --- Projects -----------------------------------------------------------------------
  await test("projects: the list shows what is open and what is asleep, each with one clear state", async () => {
    await openChats();
    await b.tap(el("#drawer .project-switch"));
    ok(await b.until(`document.querySelectorAll("#project-list .row:not(.all-projects)").length === 2`, 4000), "the closed project isn't offered");
    await b.tap(el("#project-list .all-projects"));
    ok(await b.until(`document.querySelector(".large-title h1")?.textContent === "Projects"`, 4000), "no projects screen");
    const rows = await b.ev(`[...document.querySelectorAll(".group .row")].map((r) => r.querySelector(".row-title").textContent + ": " + r.querySelector(".row-sub").textContent)`);
    ok(rows.length === 2 && rows[0].startsWith("Harbour: ") && /^Lighthouse: Closed on your Mac/.test(rows[1]), `rows: ${rows.join(" | ")}`);
    ok(await b.ev(`document.querySelectorAll(".row-more").length === 1`), "More is offered for the open project, or not for the closed one");
    await a11y("projects");
    await shot("projects");
  });

  await test("projects: a closed project still shows its chats, and says what chatting needs", async () => {
    await b.tap(`[...document.querySelectorAll(".group .row")].find((r) => r.textContent.includes("Lighthouse"))`);
    ok(await b.until(`document.querySelector(".topbar h1")?.textContent === "A lamp for the lighthouse"`, 6000), "its newest chat didn't open");
    ok(await b.until(`[...document.querySelectorAll(".msg.you .ask")].some((n) => n.textContent === "Model the lamp housing")`, 5000), "its turns didn't load without a host");
    ok(await b.until(`document.querySelector("#app").dataset.link === "closed" && document.querySelector(".composer-note").textContent.includes("open this project in Joinery on your Mac")`, 5000), "no word on why it can't chat");
    ok(await has(".composer-note") && !(await has(".composer-box")), "a message box where no message can go");
    ok(!(await b.ev(`document.querySelector("#app").scrollLeft || document.scrollingElement.scrollLeft`)), "the page slid sideways");
    await a11y("closed project");
    await shot("project-closed");
  });

  await test("projects: Remove from this list asks first, then the project is gone from the list only", async () => {
    await openChats();
    await b.tap(el("#drawer .project-switch"));
    await b.until(`!!document.querySelector("#project-list .all-projects")`, 4000);
    await b.tap(el("#project-list .all-projects"));
    await b.until(`document.querySelectorAll(".row-more").length === 1`, 4000);
    await b.tap(el(".row-more"));
    ok(await b.until(`!!${byText("dialog[open] button", "Remove from this list")}`), "no Remove from this list");
    await shot("project-remove");
    await b.tap(byText("dialog[open] button", "Remove from this list"));
    ok(await b.until(`document.querySelector("dialog.confirm[open] h2")?.textContent === "Remove Lighthouse from this list?"`, 3000), "it didn't ask");
    await b.tap(byText("dialog.confirm[open] button", "Cancel"));
    await b.until(`!document.querySelector("dialog[open]")`, 3000);
    ok(await b.ev(`document.querySelectorAll(".group .row").length === 2`), "Cancel removed it");
    await b.tap(el(".row-more"));
    await b.until(`!!${byText("dialog[open] button", "Remove from this list")}`);
    await b.tap(byText("dialog[open] button", "Remove from this list"));
    await b.until(`!!document.querySelector("dialog.confirm[open]")`, 3000);
    await b.tap(byText("dialog.confirm[open] button", "Remove"));
    // One project left: the page goes straight back into it.
    ok(await b.until(`document.querySelector("#app").dataset.link === "live"`, 10000), "didn't land back in the remaining project");
    ok(await ctl("other_exists"), "the project's folder was touched");
    const list = await b.ev(`fetch("/api/projects").then((r) => r.json()).then((d) => d.projects.map((p) => p.name))`);
    ok(list.length === 1 && list[0] === "Harbour", `still listed: ${list}`);
  });

  // --- The user's own acts: the look and the files' origins ---------------------------
  await test("look: a follow-only phone is told where to approve, with no Approve", async () => {
    await signIn("watch");
    await openChat();
    await ctl("publish", { events: [{ kind: "art_gate" }] });
    ok(await b.until(`!!document.querySelector(".user-act")`), "no card for the waiting look");
    ok(!(await b.ev(`!!${byText(".user-act button", "Review and approve")}`)), "Review and approve offered without decide");
    ok(await b.ev(`document.querySelector(".user-act").textContent.includes("Only a device allowed to decide can approve; ask on the Mac.")`), "no line saying where");
  });

  await test("look: Review and approve shows why and what changed, then asks to confirm", async () => {
    await signIn("full");
    await ctl("look", { look: { keep: false, gaps: [{ section: "lighting", heading: "Lighting", required: true }] } });
    await openChat();
    ok(await b.until(`!!${byText(".user-act button", "Review and approve")}`), "no Review and approve");
    await b.tap(byText(".user-act button", "Review and approve"));
    ok(await b.until(`!!document.querySelector('dialog[open][aria-label="The look"] .look-diff')`, 6000), "no diff in the sheet");
    ok(await b.ev(`document.querySelector(".look-reason").textContent.includes("Journeyman's change edits the look")`), "no reason");
    ok(await b.ev(`[...document.querySelectorAll(".look-diff .add")].some((n) => n.textContent.includes("Brick"))`), "no added line");
    ok(await b.ev(`[...document.querySelectorAll(".look-diff .remove")].some((n) => n.textContent.includes("#5E8F2A"))`), "no removed line");
    ok(await b.ev(`document.querySelector("dialog[open]").textContent.includes("Lighting")`), "open section not named");
    await sleep(400);
    await a11y("the look");
    await shot("look");
    await b.tap(byText("dialog[open] button", "Approve…"));
    ok(await b.until(`!!document.querySelector("dialog[open] .confirm-row")`), "no confirmation");
    ok(await b.until(`!!document.activeElement?.closest(".confirm-row") && document.activeElement.textContent.includes("Cancel")`), "Cancel not focused");
    ok(await b.ev(`document.querySelector(".confirm-row").textContent.includes("Approve this look for")`), "no question");
    ok(!(await actions("art_approval")).length, "approved before the confirmation");
    await b.ev(`document.querySelector(".confirm-row").scrollIntoView({ block: "end" })`);
    await sleep(200);
    await shot("look-confirm");
    await b.tap(byText("dialog[open] .confirm-row button", "Approve with open sections"));
    ok(await b.until(`!document.querySelector("dialog[open]")`, 4000), "the sheet stayed");
    const sent = await actions("art_approval");
    ok(sent.length === 1 && sent[0].sha256 === "a".repeat(64) && sent[0].allow_open === true, JSON.stringify(sent));
    ok(await b.until(`!document.querySelector(".user-act")`, 4000), "the card stayed after the approval");
  });

  await test("look: Journeyman asking in words offers the same Approve", async () => {
    await ctl("look", { look: { keep: false, gaps: [] } });
    await ctl("publish", { events: [{ kind: "message", text: "The art bible changed in this change. Please approve the look in /art before I save the models." }] });
    const before = (await actions("art_approval")).length;
    ok(await b.until(`!!${byText(".user-act button", "Review and approve")}`), "no Review and approve for the ask in words");
    await b.tap(byText(".user-act button", "Review and approve"));
    ok(await b.until(`!!document.querySelector('dialog[open][aria-label="The look"] .look-reason')`, 6000), "no sheet");
    await b.tap(byText("dialog[open] button", "Approve…"));
    ok(await b.until(`!!${byText("dialog[open] .confirm-row button", "Approve")}`), "no plain Approve");
    await b.tap(byText("dialog[open] .confirm-row button", "Cancel"));
    ok(await b.until(`!document.querySelector("dialog[open] .confirm-row")`), "confirmation stayed");
    ok((await actions("art_approval")).length === before, "Cancel approved");
    await b.key("Escape", "Escape", 27);
    await b.until(`!document.querySelector("dialog[open]")`, 3000);
  });

  await test("origin: the files are listed by folder, a note is kept, then confirmed", async () => {
    await ctl("publish", { events: [{ kind: "notice", level: "warn", text: "4 files under art/ have no recorded origin, so Joinery won't save the model." }] });
    ok(await b.until(`!!${byText(".user-act button", "Record where they came from")}`), "no Record where they came from");
    await b.tap(byText(".user-act button", "Record where they came from"));
    ok(await b.until(`document.querySelectorAll('dialog[open][aria-label="Files with no recorded origin"] .origin-group').length === 2`, 6000), "no folders");
    ok(await b.ev(`document.querySelector("#origin-reference").checked`), "references not the default");
    ok(!(await b.ev(`/\\bnull\\b|undefined/.test(document.querySelector("dialog[open]").textContent)`)), "null or undefined shown as text");
    ok(await b.ev(`[...document.querySelectorAll(".origin-folder input")].every((box) => box.checked)`), "not every folder chosen");
    await b.tap(el("#origin-note"));
    await b.type("made with Gemini");
    await b.ev(`document.activeElement.blur()`);
    await sleep(400);
    await a11y("origins");
    await shot("origin");
    await b.tap(el('.origin-folder input[aria-label="Record art/reference/extracted/fold"]'));
    ok(await b.until(`document.querySelector("dialog[open]").textContent.includes("3 of 4 chosen")`), "count not updated");
    await b.tap(byText("dialog[open] button", "Record…"));
    ok(await b.until(`!!document.activeElement?.closest(".confirm-row") && document.activeElement.textContent.includes("Cancel")`), "Cancel not focused");
    ok(await b.ev(`document.querySelector(".confirm-row").textContent.includes("Record 3 files as your import? Only you can say where they came from.")`), "no question");
    ok(!(await actions("origin_record")).length, "recorded before the confirmation");
    await b.tap(byText("dialog[open] .confirm-row button", "Record"));
    ok(await b.until(`!document.querySelector("dialog[open]")`, 4000), "the sheet stayed");
    const [sent] = await actions("origin_record");
    ok(sent && sent.paths.length === 3 && sent.paths.every((p) => p.startsWith("art/newart/")), JSON.stringify(sent));
    ok(sent.sha256 === "subset" && sent.note === "made with Gemini" && sent.reference === true, JSON.stringify(sent));
  });

  await test("stop: a Rule Zero stop names the user's own terminal command, with no Approve", async () => {
    // A made-up target: never a real blocked host in a test.
    await ctl("publish", { events: [{ kind: "message", level: "warn", text: "Stopped by project policy: example-gen.invalid is a blocked generative host. Ask them to approve this one call themselves: joinery approve generation example-gen.invalid --by <name>. Agents never approve." }] });
    ok(await b.until(`!!document.querySelector(".stop-card .stop-command")`, 4000), "no command on the stop card");
    ok(await b.ev(`document.querySelector(".stop-card .stop-command").textContent === "joinery approve generation example-gen.invalid --by <your name>"`), "not the exact command");
    ok(await b.ev(`document.querySelector(".stop-card").textContent.includes("own terminal on the Mac")`), "doesn't say where to run it");
    ok(!(await b.ev(`[...document.querySelectorAll(".stop-card button")].some((x) => /approve/i.test(x.textContent))`)), "an Approve button on the stop");
    await shot("stop");
    await b.tap(byText(".stop-card button", "I've read it"));
    ok(await b.until(`!document.querySelector(".stop-card")`, 3000), "the stop card stayed");
  });

  // --- Scopes -------------------------------------------------------------------------
  await ctl("change", { tx: "tx3", summary: "Lamp posts along the quay" });
  await test("scopes: follow only hides the message box, the decision and Ask about this", async () => {
    await signIn("watch");
    await openChat();
    ok(await b.until(`!!document.querySelector(".change")`), "no change card");
    ok(await has(".composer-note") && !(await has(".composer-box")), "message box shown to a follow-only phone");
    ok(!(await b.ev(`!!${byText(".change button", "Accept")} || !!${byText(".change button", "Discard")} || !!${byText(".change button", "Ask for changes")}`)), "decision or ask shown");
    await a11y("follow only");
    await shot("scope-watch");
    await b.tap(byText(".topbar button", "Chats"));
    await b.until(`document.querySelector("#app").dataset.panel === "drawer"`);
    ok(!(await b.ev(`!!${byText("#drawer button", "New chat")}`)), "New chat offered to a follow-only phone");
    await closePanel();
    await b.tap(byText(".topbar button", "Assets"));
    ok(await b.until(`document.querySelectorAll("#assets .asset-row").length === ${ASSETS}`, 6000), "a follow-only phone can't see the assets");
    await b.tap(el("#assets .asset-row"));
    ok(await b.until(`!!document.querySelector("dialog.viewer[open]")`), "no viewer");
    await sleep(350);
    await b.tap(el("dialog.viewer[open] .sheet-grip"));
    ok(await b.until(`document.querySelectorAll("dialog.viewer[open] .fact").length > 3`, 4000), "no details");
    ok(!(await b.ev(`!!${byText("dialog[open] button", "Ask about this")}`)), "Ask about this offered to a follow-only phone");
    await b.tap(byText("dialog.viewer[open] button", "Back to assets"));
    await b.until(`!document.querySelector("dialog[open]")`);
    await closePanel();
  });

  await test("scopes: chat without decide keeps Ask for changes, hides Accept and Discard", async () => {
    await signIn("chat");
    await openChat();
    ok(await b.until(`!!document.querySelector(".change")`), "no change card");
    ok(await has(".composer-box"), "no message box");
    ok(!(await b.ev(`!!${byText(".change button", "Accept")} || !!${byText(".change button", "Discard")}`)), "decision shown");
    ok(await b.ev(`!!${byText(".change button", "Ask for changes")}`), "no Ask for changes");
  });

  await test("offline: a phone that can't reach the Mac says so and recovers", async () => {
    await signIn("full");
    await b.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await b.navigate("about:blank");
    await b.navigate(`${base}/`);
    ok(await b.until(`!!${byText("button", "Try again")}`, 8000), "no offline screen");
    await a11y("offline");
    await shot("offline");
    await b.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    if (!(await b.until(`!!document.querySelector(".link.live")`, 3000))) await b.tap(byText("button", "Try again"));
    ok(await b.until(`!!document.querySelector(".link.live")`, 8000), "didn't recover");
  });

  await test("page: no script errors and nothing refused by the CSP", async () => {
    const csp = await b.ev(`window.__csp || []`);
    none(csp, "CSP refused");
    const page = await b.ev(`window.__errors || []`);
    none([...b.errors, ...page], "errors");
  });
}

main()
  .catch((error) => cases.push({ name: "suite", ok: false, detail: String(error.stack || error) }))
  .finally(() => {
    process.stdout.write(JSON.stringify({ tag, cases }) + "\n");
    b.close();
    setTimeout(() => process.exit(0), 400);
  });
