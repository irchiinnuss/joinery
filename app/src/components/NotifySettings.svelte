<script lang="ts">
  // The settings page's Notifications section (lib/notify.ts keeps the two settings).
  import { notifyPrefs, setNotifyPref, type NotifyPref } from "../lib/notify";

  let prefs = $state(notifyPrefs());
  function set(key: NotifyPref, on: boolean) {
    setNotifyPref(key, on);
    prefs = notifyPrefs();
  }
</script>

<section aria-labelledby="notify-h">
  <h3 id="notify-h">Notifications</h3>
  <div class="card">
    <label class="card-row">
      <div class="l"><b>Desktop notifications</b><span>While Joinery is in the background</span></div>
      <input type="checkbox" role="switch" checked={prefs.desktop_notifications} onchange={(e) => set("desktop_notifications", e.currentTarget.checked)} />
    </label>
    <label class="card-row" class:off={!prefs.desktop_notifications}>
      <div class="l"><b>Only when you're needed</b><span>A change to review, Go, or a question</span></div>
      <input type="checkbox" role="switch" checked={prefs.desktop_notifications_input_only} disabled={!prefs.desktop_notifications} onchange={(e) => set("desktop_notifications_input_only", e.currentTarget.checked)} />
    </label>
  </div>
</section>

<style>
  h3 { font-size: 12px; font-weight: 500; margin: 0 0 8px; color: var(--text-3); }
  .card { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); }
  .card-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--line); cursor: pointer; }
  .card-row:first-child { border-top: 0; }
  .card-row.off { cursor: default; opacity: 0.55; }
  .l { flex: 1; min-width: 0; }
  .l b { display: block; font-weight: 500; }
  .l span { color: var(--text-3); font-size: 12px; }
  input { accent-color: var(--accent); width: 16px; height: 16px; margin: 0; flex: none; }
</style>
