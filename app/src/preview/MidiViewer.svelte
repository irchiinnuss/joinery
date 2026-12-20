<script lang="ts">
  let { url }: { url: string } = $props();
  interface Note { pitch: number; start: number; dur: number; track: number }

  let notes = $state<Note[]>([]);
  let tracks = $state(0);
  let error = $state("");
  let playing = $state(false);
  let canvas: HTMLCanvasElement | undefined = $state();
  let audioCtx: AudioContext | null = null;

  function parseMidi(buf: ArrayBuffer): { notes: Note[]; tracks: number } {
    const view = new DataView(buf);
    if (buf.byteLength < 14 || view.getUint32(0) !== 0x4d546864) throw new Error("Not a valid MIDI file");
    const nTracks = view.getUint16(10);
    const tpq = view.getUint16(12) || 480;
    const out: Note[] = [];
    let pos = 14;
    for (let t = 0; t < nTracks && pos + 8 <= buf.byteLength; t++) {
      const id = view.getUint32(pos);
      const len = view.getUint32(pos + 4);
      pos += 8;
      const end = Math.min(buf.byteLength, pos + len);
      if (id !== 0x4d54726b) {
        pos = end;
        continue;
      }
      let tick = 0;
      let running = 0;
      const active = new Map<number, number>();
      while (pos < end) {
        let delta = 0;
        let b = 0;
        do {
          if (pos >= end) break;
          b = view.getUint8(pos++);
          delta = (delta << 7) | (b & 0x7f);
        } while (b & 0x80);
        tick += delta;
        if (pos >= end) break;
        let status = view.getUint8(pos);
        if (status & 0x80) {
          running = status;
          pos++;
        } else {
          status = running;
        }
        const hi = status & 0xf0;
        if (hi === 0x90 || hi === 0x80) {
          const pitch = view.getUint8(pos++);
          const vel = view.getUint8(pos++);
          if (hi === 0x90 && vel > 0) {
            active.set(pitch, tick);
          } else {
            const st = active.get(pitch);
            if (st !== undefined) {
              out.push({ pitch, start: st / tpq, dur: Math.max(0.1, (tick - st) / tpq), track: t });
              active.delete(pitch);
            }
          }
        } else if (hi === 0xa0 || hi === 0xb0 || hi === 0xe0) {
          pos += 2;
        } else if (hi === 0xc0 || hi === 0xd0) {
          pos += 1;
        } else if (status === 0xff) {
          pos++; // meta type
          let mlen = 0;
          let mb = 0;
          do {
            if (pos >= end) break;
            mb = view.getUint8(pos++);
            mlen = (mlen << 7) | (mb & 0x7f);
          } while (mb & 0x80);
          pos += mlen;
        } else if (status === 0xf0 || status === 0xf7) {
          let slen = 0;
          let sb = 0;
          do {
            if (pos >= end) break;
            sb = view.getUint8(pos++);
            slen = (slen << 7) | (sb & 0x7f);
          } while (sb & 0x80);
          pos += slen;
        } else {
          break;
        }
      }
      pos = end;
    }
    return { notes: out, tracks: nTracks };
  }

  $effect(() => {
    error = "";
    notes = [];
    if (!url) return;
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((buf) => {
        const parsed = parseMidi(buf);
        notes = parsed.notes;
        tracks = parsed.tracks;
      })
      .catch((e) => (error = String(e)));
  });

  $effect(() => {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#121418";
    ctx.fillRect(0, 0, w, h);
    if (!notes.length) return;
    const maxBeat = Math.max(4, ...notes.map((n) => n.start + n.dur));
    const minP = Math.min(...notes.map((n) => n.pitch)) - 2;
    const maxP = Math.max(...notes.map((n) => n.pitch)) + 2;
    const span = Math.max(12, maxP - minP);
    const colors = ["#60a5fa", "#34d399", "#f472b6", "#fbbf24", "#a78bfa"];
    for (const n of notes) {
      const x = (n.start / maxBeat) * w;
      const nw = Math.max(2, (n.dur / maxBeat) * w);
      const y = h - ((n.pitch - minP) / span) * h;
      const nh = Math.max(3, h / span);
      ctx.fillStyle = colors[n.track % colors.length];
      ctx.fillRect(x, y - nh, nw, nh - 1);
    }
  });

  function toggleAudition() {
    if (playing) {
      void audioCtx?.close();
      audioCtx = null;
      playing = false;
      return;
    }
    if (!notes.length) return;
    audioCtx = new AudioContext();
    playing = true;
    const base = audioCtx.currentTime + 0.05;
    const secPerBeat = 0.5;
    let endAt = base;
    for (const n of notes.slice(0, 128)) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 440 * Math.pow(2, (n.pitch - 69) / 12);
      const t0 = base + n.start * secPerBeat;
      const t1 = t0 + Math.min(2, n.dur * secPerBeat);
      gain.gain.setValueAtTime(0.08, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t1);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t1);
      if (t1 > endAt) endAt = t1;
    }
    setTimeout(() => {
      if (playing) {
        void audioCtx?.close();
        audioCtx = null;
        playing = false;
      }
    }, Math.max(200, (endAt - base) * 1000 + 100));
  }
</script>

<div class="mid-wrap">
  <div class="mid-bar">
    <span class="t2 small">{tracks} track{tracks === 1 ? "" : "s"} · {notes.length} notes</span>
    <button class="btn-mini" disabled={!notes.length} onclick={toggleAudition}>
      {playing ? "Stop audition" : "Audition"}
    </button>
  </div>
  {#if error}
    <p class="t3 small pad">{error}</p>
  {:else}
    <div class="mid-stage">
      <canvas bind:this={canvas} width="360" height="200"></canvas>
    </div>
  {/if}
</div>

<style>
  .mid-wrap { display: flex; flex-direction: column; height: 100%; }
  .mid-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; border-bottom: 1px solid var(--divider); }
  .btn-mini { padding: 2px 8px; font-size: 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: var(--text); cursor: pointer; }
  .mid-stage { flex: 1; display: flex; align-items: center; justify-content: center; padding: 12px; }
  canvas { width: 100%; height: 200px; border-radius: var(--r-md, 8px); border: 1px solid var(--divider); }
  .pad { padding: 12px; }
</style>
