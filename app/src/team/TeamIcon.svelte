<script module lang="ts">
  // The Team tab's git glyphs (Lucide, as components/Icon.svelte draws its own).
  import ArrowDown from "@lucide/svelte/icons/arrow-down";
  import ArrowDownUp from "@lucide/svelte/icons/arrow-down-up";
  import ArrowLeft from "@lucide/svelte/icons/arrow-left";
  import ArrowUp from "@lucide/svelte/icons/arrow-up";
  import Check from "@lucide/svelte/icons/check";
  import Cloud from "@lucide/svelte/icons/cloud";
  import CloudOff from "@lucide/svelte/icons/cloud-off";
  import Download from "@lucide/svelte/icons/download";
  import ExternalLink from "@lucide/svelte/icons/external-link";
  import FolderGit from "@lucide/svelte/icons/folder-git-2";
  import GitBranch from "@lucide/svelte/icons/git-branch";
  import GitMerge from "@lucide/svelte/icons/git-merge";
  import GitPullRequest from "@lucide/svelte/icons/git-pull-request";
  import GitPullRequestArrow from "@lucide/svelte/icons/git-pull-request-arrow";
  import Lock from "@lucide/svelte/icons/lock";
  import MessageSquare from "@lucide/svelte/icons/message-square";
  import RefreshCw from "@lucide/svelte/icons/refresh-cw";
  import Upload from "@lucide/svelte/icons/upload";

  const ICONS = {
    down: ArrowDown, diverged: ArrowDownUp, back: ArrowLeft, up: ArrowUp, check: Check, cloud: Cloud, offline: CloudOff,
    pull: Download, external: ExternalLink, share: FolderGit, branch: GitBranch, merge: GitMerge, review: GitPullRequest,
    shareBranch: GitPullRequestArrow, lock: Lock, comment: MessageSquare, fetch: RefreshCw, push: Upload,
  };
  export type TeamIconName = keyof typeof ICONS;
</script>

<script lang="ts">
  let { name, size = 14 }: { name: TeamIconName; size?: number } = $props();
  const Glyph = $derived(ICONS[name]);
</script>

<Glyph class="ico" {size} strokeWidth={1.5} aria-hidden="true" />
