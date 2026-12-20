<script lang="ts">
  import { readFile, saveFile } from "../../files/api";
  import { toast } from "../../lib/toast";

  let { project }: { project: string } = $props();
  let raw = $state("");
  let baseHash = $state("");
  let loaded = $state(false);
  let missing = $state(false);
  let saving = $state(false);
  let swatches = $state<string[]>([]);
  let triBudget = $state("");
  let lufsTarget = $state("");

  const HEX_RE = /#[0-9a-fA-F]{6}\b/g;

  $effect(() => {
    if (!project) return;
    loaded = false;
    missing = false;
    void readFile(project, "art/bible.md")
      .then((res) => {
        raw = res.text;
        baseHash = res.sha256;
        swatches = [...new Set(res.text.match(HEX_RE) ?? [])].slice(0, 10);
        triBudget = res.text.match(/(\d[\d,]*)\s*(?:triangles|tris)/i)?.[1]?.replace(/,/g, "") ?? "";
        lufsTarget = res.text.match(/(-\d+(?:\.\d+)?)\s*LUFS/i)?.[1] ?? "";
        loaded = true;
      })
      .catch(() => {
        missing = true;
        loaded = true;
      });
  });

  function updateSwatch(index: number, nextHex: string) {
    const prev = swatches[index];
    if (!prev || prev.toLowerCase() === nextHex.toLowerCase()) return;
    swatches[index] = nextHex.toUpperCase();
    raw = raw.split(prev).join(nextHex.toUpperCase());
  }

  async function saveBible() {
    if (!project || !raw) return;
    saving = true;
    try {
      let next = raw;
      if (triBudget.trim() && /(\d[\d,]*)(\s*(?:triangles|tris))/i.test(next)) {
        next = next.replace(/(\d[\d,]*)(\s*(?:triangles|tris))/i, `${triBudget.trim()}$2`);
      }
      if (lufsTarget.trim() && /(-\d+(?:\.\d+)?)(\s*LUFS)/i.test(next)) {
        next = next.replace(/(-\d+(?:\.\d+)?)(\s*LUFS)/i, `${lufsTarget.trim()}$2`);
      }
      const res = await saveFile(project, "art/bible.md", next, baseHash);
      raw = next;
      baseHash = res.sha256;
      toast.success("Saved art/bible.md");
    } catch (e) {
      toast.failure("Couldn't save art bible", e);
    } finally {
      saving = false;
    }
  }
</script>

<h4>Visual Art Bible</h4>
<div class="card">
  {#if !loaded}
    <div class="srow"><div class="l"><span class="skel" aria-label="Loading"></span></div></div>
  {:else if missing}
    <div class="srow">
      <div class="l">
        <b>No art bible found</b>
        <span>Ask Journeyman to draft one, then approve it with /art.</span>
      </div>
    </div>
  {:else}
    <div class="srow">
      <div class="l">
        <b>Palette swatches</b>
        <span>Click any colour swatch to update it across art/bible.md</span>
        <div class="swatches">
          {#each swatches as hex, idx (idx)}
            <label class="swatch" title={hex}>
              <input type="color" value={hex} oninput={(e) => updateSwatch(idx, e.currentTarget.value)} />
              <span class="mono">{hex}</span>
            </label>
          {:else}
            <span class="t3 small">No #RRGGBB hex colours in art/bible.md yet.</span>
          {/each}
        </div>
      </div>
    </div>
    <div class="srow">
      <div class="l">
        <b>Triangle & loudness budgets</b>
        <span>Measured automatically on every asset before Review</span>
      </div>
      <div class="budgets">
        <label class="small t2">
          Tris
          <input class="input sm-in" type="number" min="100" step="100" bind:value={triBudget} placeholder="2000" />
        </label>
        <label class="small t2">
          LUFS
          <input class="input sm-in" type="number" max="0" step="0.5" bind:value={lufsTarget} placeholder="-16" />
        </label>
        <button class="btn sm" disabled={saving} onclick={() => void saveBible()}>
          {saving ? "Saving…" : "Save bible"}
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .swatches { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .swatch { display: inline-flex; align-items: center; gap: 5px; padding: 3px 7px; border: 1px solid var(--line); border-radius: var(--r-sm); font-size: 11px; cursor: pointer; }
  .swatch input[type="color"] { width: 16px; height: 16px; border: 0; padding: 0; background: transparent; cursor: pointer; }
  .budgets { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .sm-in { width: 78px; padding: 4px 6px; font-size: 12px; }
</style>
