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

async function signIn(who) {
  await b.send("Network.clearBrowserCookies");
  await b.send("Network.setCookie", { name: "joinery_remote", value: TOKENS[who], url: base, httpOnly: true, secure: true, sameSite: "Strict" });
}

async function openChat() {
  await b.navigate("about:blank");
  await b.navigate(`${base}/`);
  ok(await b.until(`!!document.querySelector(".row")`), "no project row");
  await b.tap(el(".row"));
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
    ok(await b.until(`!!document.querySelector(".row")`, 10000), "not on the projects screen after Allow");
  });

  await test("pairing: inputs never zoom the page on iOS (16 px or more)", async () => {
    await b.navigate("about:blank");
    await b.navigate(`${base}/#pair=ABCDEFGHJK`);
    await b.until(`!!document.querySelector("#pair-code")`);
    const small = await b.ev(`[...document.querySelectorAll("input, textarea")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id)`);
    none(small, "inputs under 16 px");
  });

  // --- Projects -----------------------------------------------------------------------
  await signIn("full");
  await test("projects: the open project is listed with what waits", async () => {
    await b.navigate("about:blank");
    await b.navigate(`${base}/`);
    ok(await b.until(`document.querySelectorAll(".row").length === 1`), "not one row");
    const sub = await b.ev(`document.querySelector(".row-sub").textContent`);
    ok(sub.includes("change waits") && sub.includes("To-do"), `subline: ${sub}`);
    ok(await has(".row .pill.accent"), "no waiting badge");
    await a11y("projects");
    await shot("projects");
  });

  // --- The chat -----------------------------------------------------------------------
  await test("chat: transcript, folded steps and Journeyman's formatting", async () => {
    await b.tap(el(".row"));
    ok(await b.until(`!!document.querySelector(".link.live")`, 10000), "not live");
    ok(await b.until(`!!document.querySelector(".change")`), "no change card");
    ok(await b.ev(`[...document.querySelectorAll(".msg.you .bubble")].some((p) => p.textContent === "Make the hedge taller")`), "request missing");
    ok(await b.ev(`document.querySelector(".steps .steps-label").textContent === "3 steps"`), "steps not folded into one group");
    ok(await b.ev(`!!document.querySelector(".prose strong") && document.querySelectorAll(".prose li").length === 2`), "reply Markdown not rendered");
    const app = await b.ev(`Math.abs(document.querySelector("#app").getBoundingClientRect().height - innerHeight)`);
    ok(app < 2, `the chat isn't the screen's height (off by ${app})`);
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
    // Start from the top of the page, as a fresh visit does.
    await b.ev(`(() => { const start = document.createElement("span"); start.tabIndex = -1; document.body.prepend(start); start.focus(); start.remove(); })()`);
    const order = [];
    for (let i = 0; i < 4; i += 1) {
      await b.key("Tab", "Tab", 9);
      order.push(await b.ev(`(() => { const a = document.activeElement; const s = getComputedStyle(a); return { name: (a.getAttribute("aria-label") || a.textContent || a.id).trim().slice(0, 30), ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 }; })()`));
    }
    ok(order[0].name === "Projects and chats" && order[1].name === "Settings", `order: ${order.map((o) => o.name).join(" > ")}`);
    none(order.filter((o) => !o.ring).map((o) => o.name), "no focus ring on");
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
  });

  await test("review: a change with notes must be opened before Accept", async () => {
    ok(await b.ev(`!!${byText(".change button", "Open the change")} && !${byText(".change button", "Accept")}`), "Accept offered too early");
    await b.tap(byText(".change button", "Open the change"));
    ok(await b.until(`!!${byText(".change button", "Accept")}`), "Accept not offered after opening");
    ok(await has(".diff .add"), "diff not shown");
    await shot("review-open");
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
    ok(await b.ev(`document.querySelector(".about-text").textContent.includes("Gate in the harbour hedge")`), "no 'about' line");
    ok(await b.ev(`document.querySelector("#message").placeholder === "What should change?"`), "placeholder");
    await shot("ask");
    await b.type("Make the gate oak, not iron");
    await b.tap(el(".round.send"));
    ok(await b.until(`document.querySelector(".about").hidden`), "about line stayed");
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

  await test("drawer: projects and chats, Escape closes it and focus comes back", async () => {
    await b.tap(byText(".topbar button", "Projects and chats"));
    ok(await b.until(`!!document.querySelector("dialog.drawer[open] .row")`), "drawer empty");
    await inject();
    none(await ui("names()"), "drawer controls without a name");
    none(await ui("targets(44)"), "drawer targets under 44 px");
    await shot("drawer");
    await b.key("Escape", "Escape", 27);
    ok(await b.until(`!document.querySelector("dialog[open]")`), "drawer didn't close");
    ok(await b.ev(`document.activeElement?.getAttribute("aria-label") === "Projects and chats"`), "focus didn't return to the menu button");
  });

  await test("motion: sheets slide, and stand still under reduced motion", async () => {
    await b.tap(byText(".topbar button", "Settings"));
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

  await test("long chat: 600 messages render lazily and a new one never moves what you read", async () => {
    const events = [];
    for (let i = 0; i < 300; i += 1) {
      events.push({ kind: "request", chat_id: "c1", text: `Question ${i}: what about the lamp posts along the quay?` });
      events.push({ kind: "message", text: `Answer ${i}. The lamp posts stay at 3 m; I only moved the one blocking the gate.\n\n- kept the light radius\n- kept the colour` });
    }
    await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = c.scrollHeight; })()`);
    await sleep(300);
    await ctl("publish", { events });
    ok(await b.until(`[...document.querySelectorAll(".msg.reply")].some((n) => n.textContent.startsWith("Answer 299"))`, 15000), "the last answer never showed");
    await sleep(500);
    const drawn = await b.ev(`document.querySelectorAll(".log > li").length`);
    ok(drawn <= 70, `${drawn} messages in the page (should be the latest ~60)`);
    const gap = await b.ev(`(() => { const c = document.querySelector("#chat"); return c.scrollHeight - c.scrollTop - c.clientHeight; })()`);
    ok(gap < 80, `not at the bottom after the burst (${gap}px away)`);
    // Scrolling to the top brings earlier ones in without moving what is on screen.
    const top = await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = 500; window.__first = [...document.querySelectorAll(".log > li.msg")][0]; return window.__first.getBoundingClientRect().top; })()`);
    await b.ev(`document.querySelector("#chat").scrollTop = 300`);
    ok(await b.until(`document.querySelectorAll(".log > li").length > ${drawn}`, 3000), "earlier messages never came in");
    const moved = await b.ev(`window.__first.getBoundingClientRect().top`);
    ok(Math.abs(moved - (top + 200)) < 3, `loading earlier moved the reading position by ${moved - top - 200}px`);
    await b.ev(`(() => { const c = document.querySelector("#chat"); c.scrollTop = c.scrollHeight / 2; })()`);
    await sleep(400);
    const before = await b.ev(`(() => { const c = document.querySelector("#chat"); const li = [...document.querySelectorAll(".log > li")].find((n) => n.getBoundingClientRect().top > c.getBoundingClientRect().top); window.__anchor = li; return { top: c.scrollTop, y: li.getBoundingClientRect().top }; })()`);
    await ctl("publish", { events: [{ kind: "message", text: "One more thing arrived." }] });
    ok(await b.until(`[...document.querySelectorAll(".msg.reply")].some((n) => n.textContent === "One more thing arrived.")`), "new message missing");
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

  await test("safe area: the bars clear the notch and the home indicator", async () => {
    try {
      await b.send("Emulation.setSafeAreaInsetsOverride", { insets: device.insets });
    } catch (error) {
      cases.push({ name: "safe area: (skipped, this Chrome can't emulate insets)", ok: true, skipped: true });
      return;
    }
    await sleep(300);
    const pads = await b.ev(`({ top: parseFloat(getComputedStyle(document.querySelector(".topbar")).paddingTop), bottom: parseFloat(getComputedStyle(document.querySelector(".composer")).paddingBottom) })`);
    ok(pads.top >= device.insets.top, `top bar padding ${pads.top} < ${device.insets.top}`);
    ok(pads.bottom >= device.insets.bottom, `composer padding ${pads.bottom} < ${device.insets.bottom}`);
    await shot("safe-area");
    await b.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  await test("offline: the server goes away, the chat says it is reconnecting, then comes back", async () => {
    await ctl("stop_web");
    ok(await b.until(`!!document.querySelector(".link.asleep")`, 10000), "never said asleep");
    ok(await b.ev(`document.querySelector("#message").placeholder.startsWith("Write now")`), "placeholder didn't change");
    await shot("reconnecting");
    await ctl("start_web");
    ok(await b.until(`!!document.querySelector(".link.live")`, 30000), "never came back");
  });

  // --- Scopes -------------------------------------------------------------------------
  await ctl("change", { tx: "tx3", summary: "Lamp posts along the quay" });
  await test("scopes: follow only hides the message box and the decision", async () => {
    await signIn("watch");
    await openChat();
    ok(await b.until(`!!document.querySelector(".change")`), "no change card");
    ok(await has(".composer-note") && !(await has(".composer-box")), "message box shown to a follow-only phone");
    ok(!(await b.ev(`!!${byText(".change button", "Accept")} || !!${byText(".change button", "Discard")} || !!${byText(".change button", "Ask for changes")}`)), "decision or ask shown");
    await a11y("follow only");
    await shot("scope-watch");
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
    // Back online, it looks again by itself; Try again is there if it doesn't.
    if (!(await b.until(`!!document.querySelector(".row")`, 3000))) await b.tap(byText("button", "Try again"));
    ok(await b.until(`!!document.querySelector(".row")`, 8000), "didn't recover");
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
