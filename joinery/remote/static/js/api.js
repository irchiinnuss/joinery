// The Remote server's API (joinery/remote/server.py). Cookies carry the device token;
// a change also carries the custom header a cross-site form can't send.

export class Offline extends Error {}

export async function get(path) {
  return call(path);
}

export async function post(path, body) {
  return call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Joinery-Remote": "1" },
    body: JSON.stringify(body),
  });
}

async function call(path, options = {}) {
  let answer;
  try {
    answer = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options });
  } catch (error) {
    throw new Offline(String(error));
  }
  const data = await answer.json().catch(() => ({}));
  return { status: answer.status, ok: answer.ok, data };
}

// The project's live events, resumed from the last seq after a drop. One try per open():
// the page decides when to try again (it first asks whether the project still has a
// host, so a host that simply ended is never mistaken for a Mac that is offline).
export class Stream {
  constructor(projectId, handlers) {
    this.projectId = projectId;
    this.handlers = handlers;
    this.seq = 0;
    this.started = 0;
    this.source = null;
    this.closed = false;
  }

  open() {
    if (this.closed) return;
    if (this.source) this.source.close();
    const path = `/api/projects/${this.projectId}/events?since=${this.seq}&started=${this.started}`;
    const source = new EventSource(path);
    this.source = source;
    const mine = () => this.source === source && !this.closed;
    source.addEventListener("hello", (message) => {
      if (!mine()) return;
      const hello = JSON.parse(message.data);
      // Another host than last time: its events start over, and so does what they built.
      const fresh = hello.started !== this.started;
      if (fresh) this.seq = 0;
      this.started = hello.started;
      // Events up to here are the catch-up: shown, never announced.
      this.caughtUp = hello.seq;
      this.handlers.hello(hello, fresh);
    });
    source.addEventListener("event", (message) => {
      if (!mine()) return;
      this.seq = Number(message.lastEventId) || this.seq;
      this.handlers.event(JSON.parse(message.data), this.seq <= (this.caughtUp || 0));
    });
    source.addEventListener("notice", (message) => { if (mine()) this.handlers.notice(JSON.parse(message.data)); });
    source.addEventListener("gone", (message) => {
      if (!mine()) return;
      const why = JSON.parse(message.data || "{}");
      source.close();
      this.source = null;
      this.handlers.gone(why.reason || "closed");
    });
    source.onerror = () => {
      if (!mine()) return;
      source.close();
      this.source = null;
      this.handlers.down();
    };
  }

  get live() {
    return !!this.source;
  }

  close() {
    this.closed = true;
    if (this.source) this.source.close();
    this.source = null;
  }
}
