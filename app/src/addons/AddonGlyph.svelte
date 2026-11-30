<script lang="ts">
  // A 32px tile with the add-on's initials, tinted by its kind from theme tokens.
  let { name, kind, size = 32 }: { name: string; kind: string; size?: number } = $props();
  const initials = $derived.by(() => {
    const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
    if (!words.length) return "?";
    if (words.length === 1) return words[0].slice(0, 2);
    const digits = words.find((w) => /^\d/.test(w));
    if (digits) return digits.slice(0, 2).toUpperCase() + (/^\d+$/.test(digits) ? words[0][0].toUpperCase() : "");
    return (words[0][0] + words[1][0]).toUpperCase();
  });
</script>

<span class="addon-glyph {kind}" style:--size="{size}px" aria-hidden="true">{initials.slice(0, 2)}</span>

<style>
  .addon-glyph {
    --tone: var(--tint);
    width: var(--size); height: var(--size); flex: none; display: grid; place-items: center;
    border-radius: var(--r-sm); font-size: 12px; font-weight: 600; letter-spacing: -.01em;
    background: color-mix(in srgb, var(--tone) 22%, var(--bg-raised));
    color: color-mix(in srgb, var(--tone) 55%, var(--text));
    border: 1px solid color-mix(in srgb, var(--tone) 30%, var(--line));
  }
  .addon-glyph.library { --tone: var(--ok); }
  .addon-glyph.generative { --tone: var(--pending); }
  .addon-glyph.tool, .addon-glyph.mcp { --tone: var(--tint); }
</style>
