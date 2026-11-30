<script lang="ts" module>
  /** The hub's own 16px line icons (same stroke as lib/icons.ts). */
  const PATHS: Record<string, string> = {
    puzzle:
      '<path d="M3 5.5h2.2a1.3 1.3 0 1 1 2.6 0H10v2.2a1.3 1.3 0 1 1 0 2.6V13H7.8a1.3 1.3 0 1 0-2.6 0H3v-2.7a1.3 1.3 0 1 0 0-2.6z"/>',
    half: '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none"/>',
    globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5C6.4 11.9 5.7 10 5.7 8S6.4 4.1 8 2.5"/>',
    plug: '<path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0zM8 11v2.5"/>',
    folder: '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
    key: '<circle cx="5" cy="10.5" r="2.5"/><path d="m6.8 8.7 5.2-5.2M10.5 5l1.5 1.5"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
    terminal: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m4.8 6.3 2 1.7-2 1.7M8.5 10h2.7"/>',
    download: '<path d="M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13.5h10"/>',
    search: '<circle cx="7.2" cy="7.2" r="4.4"/><path d="m10.5 10.5 3 3"/>',
    chevL: '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
    check: '<path d="m3.5 8.5 3 3 6-7"/>',
    file: '<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>',
    lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  };
</script>

<script lang="ts">
  let { name, cls = "" }: { name: string; cls?: string } = $props();
</script>

<svg class="ico {cls}" viewBox="0 0 16 16" aria-hidden="true">{@html PATHS[name] ?? ""}</svg>
