<script lang="ts">
  // Settings › Advanced › Chat: whether voice input works here, that it stays on
  // this computer, and how to turn it on when it doesn't (lib/voice.svelte.ts).
  import { onMount } from "svelte";
  import { refreshVoice, voice } from "../../lib/voice.svelte";
  import { shortcutLabel } from "../../lib/shortcuts.svelte";

  let checked = $state(false);
  let checking = $state(false);
  onMount(() => void check());
  async function check() {
    checking = true;
    await refreshVoice();
    checking = false;
    checked = true;
  }

  const s = $derived(voice.status);
  const engine = $derived(s?.engine === "apple-speech" ? "Apple speech recognition" : s?.engine === "whisper.cpp" ? "whisper.cpp" : "");
  const summary = $derived.by(() => {
    if (!checked && !s) return "";
    if (!s) return "Voice input isn't part of this build.";
    if (!s.available) return "Unavailable";
    const lang = s.locale ? ` (${s.locale.replace("_", "-")})` : "";
    return `On this computer, with ${engine}${lang}. Nothing is sent anywhere.`;
  });
</script>

<div class="srow" title="Speak into the message box: hold the mic to talk, or click it to start and stop. The words stay editable and are never sent by themselves.">
  <div class="l">
    <b>Voice input</b>
    {#if summary}<span>{summary}{#if s?.available} Hold the mic{#if shortcutLabel("voice")} or press {shortcutLabel("voice")}{/if}.{/if}</span>{:else}<span class="skel" aria-label="Checking"></span>{/if}
    {#if s?.reason}<span class="why" role="note">{s.reason}</span>{/if}
  </div>
  <button class="btn sm" disabled={checking} onclick={() => void check()}>{checking ? "Checking…" : "Check again"}</button>
</div>

<style>
  .why { display: block; margin-top: 4px; color: var(--text-2); }
</style>
