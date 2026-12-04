<script lang="ts" module>
  // Lucide icons (ISC licence), one import per icon so the build keeps only
  // the ones the app names (DESIGN.md Shapes): 16px, 14px small, stroke 1.5,
  // round caps and joins. The app's names stay; each maps to a Lucide icon.
  import ArrowUp from "@lucide/svelte/icons/arrow-up";
  import Box from "@lucide/svelte/icons/box";
  import Check from "@lucide/svelte/icons/check";
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import CircleX from "@lucide/svelte/icons/circle-x";
  import Clock from "@lucide/svelte/icons/clock";
  import Contrast from "@lucide/svelte/icons/contrast";
  import Copy from "@lucide/svelte/icons/copy";
  import Download from "@lucide/svelte/icons/download";
  import File from "@lucide/svelte/icons/file";
  import Folder from "@lucide/svelte/icons/folder";
  import Globe from "@lucide/svelte/icons/globe";
  import Image from "@lucide/svelte/icons/image";
  import Inbox from "@lucide/svelte/icons/inbox";
  import Info from "@lucide/svelte/icons/info";
  import Key from "@lucide/svelte/icons/key";
  import LayoutGrid from "@lucide/svelte/icons/layout-grid";
  import LoaderCircle from "@lucide/svelte/icons/loader-circle";
  import Lock from "@lucide/svelte/icons/lock";
  import MessageSquare from "@lucide/svelte/icons/message-square";
  import Mic from "@lucide/svelte/icons/mic";
  import MonitorPlay from "@lucide/svelte/icons/monitor-play";
  import Moon from "@lucide/svelte/icons/moon";
  import PanelLeft from "@lucide/svelte/icons/panel-left";
  import PanelRight from "@lucide/svelte/icons/panel-right";
  import Pause from "@lucide/svelte/icons/pause";
  import Play from "@lucide/svelte/icons/play";
  import Plug from "@lucide/svelte/icons/plug";
  import Plus from "@lucide/svelte/icons/plus";
  import Puzzle from "@lucide/svelte/icons/puzzle";
  import RefreshCw from "@lucide/svelte/icons/refresh-cw";
  import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
  import Search from "@lucide/svelte/icons/search";
  import Settings from "@lucide/svelte/icons/settings";
  import Smartphone from "@lucide/svelte/icons/smartphone";
  import Square from "@lucide/svelte/icons/square";
  import SquareTerminal from "@lucide/svelte/icons/square-terminal";
  import Sun from "@lucide/svelte/icons/sun";
  import Target from "@lucide/svelte/icons/target";
  import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
  import Undo2 from "@lucide/svelte/icons/undo-2";
  import User from "@lucide/svelte/icons/user";
  import Volume2 from "@lucide/svelte/icons/volume-2";
  // The Files view (src/files).
  import FileCode from "@lucide/svelte/icons/file-code";
  import FileText from "@lucide/svelte/icons/file-text";
  import FolderOpen from "@lucide/svelte/icons/folder-open";
  import ExternalLink from "@lucide/svelte/icons/external-link";
  import ListTree from "@lucide/svelte/icons/list-tree";
  import Eye from "@lucide/svelte/icons/eye";
  import EyeOff from "@lucide/svelte/icons/eye-off";
  import TextSearch from "@lucide/svelte/icons/text-search";
  import MapIcon from "@lucide/svelte/icons/map";
  import X from "@lucide/svelte/icons/x";
  // Chat context: "Add to chat", the @ picker, parts, the attachment drawer.
  import MessageSquarePlus from "@lucide/svelte/icons/message-square-plus";
  import AtSign from "@lucide/svelte/icons/at-sign";
  import Layers from "@lucide/svelte/icons/layers";
  import Paperclip from "@lucide/svelte/icons/paperclip";
  import GripVertical from "@lucide/svelte/icons/grip-vertical";
  import Crosshair from "@lucide/svelte/icons/crosshair";
  import GitCommitHorizontal from "@lucide/svelte/icons/git-commit-horizontal";
  import GitBranch from "@lucide/svelte/icons/git-branch";
  import Zap from "@lucide/svelte/icons/zap";
  // The Whiteboard prototype (src/whiteboard).
  import Minus from "@lucide/svelte/icons/minus";
  import Scan from "@lucide/svelte/icons/scan";
  import FileDiff from "@lucide/svelte/icons/file-diff";
  import Presentation from "@lucide/svelte/icons/presentation";
  // The context menu, the Add-ons hub and the preview's animation controls.
  import Scissors from "@lucide/svelte/icons/scissors";
  import ClipboardPaste from "@lucide/svelte/icons/clipboard-paste";
  import TextSelect from "@lucide/svelte/icons/text-select";
  import Pencil from "@lucide/svelte/icons/pencil";
  import Trash2 from "@lucide/svelte/icons/trash-2";
  import Ellipsis from "@lucide/svelte/icons/ellipsis";
  import Power from "@lucide/svelte/icons/power";
  import Repeat from "@lucide/svelte/icons/repeat";
  import ShieldAlert from "@lucide/svelte/icons/shield-alert";
  import Link from "@lucide/svelte/icons/link";
  // The chat: a turn's to-do, its helpers, jump to the latest message.
  import ListChecks from "@lucide/svelte/icons/list-checks";
  import Users from "@lucide/svelte/icons/users";
  import ArrowDown from "@lucide/svelte/icons/arrow-down";

  // The scene view (src/scene): its kinds, the move / turn / size handles, undo and redo, pop out.
  import Clapperboard from "@lucide/svelte/icons/clapperboard";
  import LandPlot from "@lucide/svelte/icons/land-plot";
  import Package from "@lucide/svelte/icons/package";
  import ScrollText from "@lucide/svelte/icons/scroll-text";
  import AppWindow from "@lucide/svelte/icons/app-window";
  import Move3d from "@lucide/svelte/icons/move-3d";
  import Rotate3d from "@lucide/svelte/icons/rotate-3d";
  import Scaling from "@lucide/svelte/icons/scaling";
  import Redo2 from "@lucide/svelte/icons/redo-2";
  import Maximize from "@lucide/svelte/icons/maximize";
  import PictureInPicture2 from "@lucide/svelte/icons/picture-in-picture-2";
  import Camera from "@lucide/svelte/icons/camera";
  import Lightbulb from "@lucide/svelte/icons/lightbulb";
  import Shapes from "@lucide/svelte/icons/shapes";

  const ICONS: Record<string, typeof Settings> = {
    bolt: Zap,
    chat: MessageSquare,
    check: Check,
    chevD: ChevronDown,
    chevL: ChevronLeft,
    chevR: ChevronRight,
    circleX: CircleX,
    clock: Clock,
    cog: Settings,
    copy: Copy,
    cube: Box,
    download: Download,
    file: File,
    folder: Folder,
    globe: Globe,
    grid: LayoutGrid,
    // A generative add-on: the half-filled circle.
    half: Contrast,
    image: Image,
    inbox: Inbox,
    // A note from Journeyman or the app: no sparkle for anything AI.
    info: Info,
    key: Key,
    loader: LoaderCircle,
    lock: Lock,
    mic: Mic,
    moon: Moon,
    panel: PanelRight,
    panelLeft: PanelLeft,
    panelRight: PanelRight,
    pause: Pause,
    // A paired phone (Joinery Remote): a chat it started, a request it still runs.
    phone: Smartphone,
    play: Play,
    plug: Plug,
    plus: Plus,
    puzzle: Puzzle,
    refresh: RefreshCw,
    revert: RotateCcw,
    search: Search,
    send: ArrowUp,
    settings: Settings,
    sound: Volume2,
    stop: Square,
    sun: Sun,
    target: Target,
    terminal: SquareTerminal,
    undo: Undo2,
    user: User,
    viewport: MonitorPlay,
    warn: TriangleAlert,
    x: X,
    // The Files view (src/files).
    fileCode: FileCode,
    fileText: FileText,
    folderOpen: FolderOpen,
    external: ExternalLink,
    listTree: ListTree,
    eye: Eye,
    eyeOff: EyeOff,
    textSearch: TextSearch,
    minimap: MapIcon,
    // Chat context.
    msgPlus: MessageSquarePlus,
    at: AtSign,
    layers: Layers,
    clip: Paperclip,
    grip: GripVertical,
    crosshair: Crosshair,
    commit: GitCommitHorizontal,
    branch: GitBranch,
    // The Whiteboard prototype.
    minus: Minus,
    fit: Scan,
    fileDiff: FileDiff,
    whiteboard: Presentation,
    // The context menu, the Add-ons hub, the preview's animation controls.
    scissors: Scissors,
    paste: ClipboardPaste,
    selectAll: TextSelect,
    pencil: Pencil,
    trash: Trash2,
    more: Ellipsis,
    power: Power,
    repeat: Repeat,
    shield: ShieldAlert,
    link: Link,
    // The chat: a turn's to-do, its helpers, jump to the latest message.
    listChecks: ListChecks,
    helper: Users,
    arrowDown: ArrowDown,
    // The scene view.
    scene: Clapperboard,
    level: LandPlot,
    object: Package,
    script: ScrollText,
    ui: AppWindow,
    move: Move3d,
    rotate: Rotate3d,
    scale: Scaling,
    redo: Redo2,
    maximize: Maximize,
    popOut: PictureInPicture2,
    camera: Camera,
    light: Lightbulb,
    shapes: Shapes,
  };
</script>

<script lang="ts">
  let { name, cls = "" }: { name: string; cls?: string } = $props();
  const Glyph = $derived(ICONS[name]);
  const size = $derived(/(^|\s)sm(\s|$)/.test(cls) ? 14 : 16);
</script>

{#if Glyph}<Glyph class="ico {cls}" {size} strokeWidth={1.5} aria-hidden="true" />{:else}<svg class="ico {cls}" viewBox="0 0 24 24" aria-hidden="true"></svg>{/if}
