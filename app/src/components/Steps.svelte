<script lang="ts">
  import Status from "./Status.svelte";
  import Icon from "./Icon.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { toolInfo } from "../lib/format";
  import type { Step } from "../lib/transcript";

  /** One collapsible block per tool (option B): the tool, what it did last, its ops. */
  let { tool, steps }: { tool: string; steps: Step[] } = $props();
  let open = $state(false);
  const running = $derived(steps.some((s) => s.state === "running"));
  const failed = $derived(steps.filter((s) => s.state === "failed").length);
  const last = $derived(steps.findLast((s) => s.text)?.text ?? "");
</script>

<div class="steps" data-open={open}>
  <button class="steps-head" onclick={() => (open = !open)}>
    <ToolGlyph {tool} />
    <span class="label"><b>{toolInfo(tool).name}</b>{#if last}<span class="t3">&nbsp;· {last}</span>{/if}</span>
    {#if running}<Status status="making" />{/if}
    <span class="t3 num cnt">{steps.length} {steps.length === 1 ? "op" : "ops"}{failed ? ` · ${failed} failed` : ""}</span>
    <!-- Lucide's chevron as plain markup, like the done marks below: a long chat has many. -->
    <svg class="ico sm chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
  </button>
  <div class="steps-body">
    <div>
      {#each steps as s, i (i)}
        <div class="step">
          <!-- The done mark is plain markup (Lucide's check): a long chat has hundreds,
               and an icon component each stalls the chat's first paint. -->
          {#if s.state === "running"}<Status status="making" />{:else if s.state === "failed"}<Icon name="x" cls="sm bad" />{:else}<svg class="ico sm ck" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>{/if}
          <span class="op">{s.text}</span>
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .steps-head { height: 34px; font-size: 13px; }
  .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
  .label b { font-weight: 500; color: var(--text); }
  .cnt { flex: none; }
  .steps-head :global(.chev) { margin-left: 0; }
  .step :global(.ck) { color: var(--ok); }
  .step :global(.bad) { color: var(--bad); }
</style>
