---
version: alpha
name: Joinery
description: "Chat-driven game-dev studio. Unslop workshop: polish and brass on a graphite ramp warmed toward bench wood, with a brass scribe line on the change being decided."
colors:
  primary: "#1f1d1a"
  primary-hover: "#38352f"
  on-primary: "#ffffff"
  primary-soft: "#efede9"
  surface: "#faf9f7"
  surface-sidebar: "#f3f2ef"
  surface-raised: "#ffffff"
  surface-sunk: "#ecebe7"
  surface-hover: "#f4f3f0"
  surface-sidebar-hover: "#e9e7e3"
  surface-selected: "#e3e1dc"
  surface-selected-raised: "#edebe7"
  line: "#ebe9e5"
  line-strong: "#dcdad5"
  divider: "#d6d4cf"
  on-surface: "#1f1d1a"
  on-surface-variant: "#53504a"
  on-surface-muted: "#64605a"
  status-pending: "#b07d36"
  status-pending-text: "#8a5f22"
  status-pending-soft: "#f3ebdf"
  accent: "#8a5f22"
  status-making: "#50525d"
  status-accepted: "#2f9e5b"
  status-accepted-text: "#27824b"
  status-discarded: "#8c8880"
  status-failed: "#d14b4b"
  status-failed-text: "#c24444"
  viewport: "#1d1f24"
  primary-dark: "#efebe4"
  primary-hover-dark: "#ffffff"
  on-primary-dark: "#12110f"
  primary-soft-dark: "#2d2b28"
  surface-dark: "#121110"
  surface-sidebar-dark: "#0d0c0b"
  surface-raised-dark: "#181715"
  surface-sunk-dark: "#090908"
  surface-hover-dark: "#22211e"
  surface-sidebar-hover-dark: "#171614"
  surface-selected-dark: "#1f1d1b"
  surface-selected-raised-dark: "#2a2826"
  line-dark: "#2b2927"
  line-strong-dark: "#383633"
  divider-dark: "#423f3b"
  on-surface-dark: "#ece9e3"
  on-surface-variant-dark: "#ada89f"
  on-surface-muted-dark: "#8b867d"
  status-pending-dark: "#e6b66b"
  status-pending-text-dark: "#e6b66b"
  status-pending-soft-dark: "#2a2318"
  accent-dark: "#e6b66b"
  status-making-dark: "#cbc7c0"
  status-accepted-dark: "#4cc27c"
  status-accepted-text-dark: "#4cc27c"
  status-discarded-dark: "#827d75"
  status-failed-dark: "#ef6b6b"
  status-failed-text-dark: "#ef6b6b"
  viewport-dark: "#161616"
  overlay: "#16181c"
  on-overlay: "#ffffff"
  on-viewport: "#dfe1e6"
  tool-godot: "#3e7aa7"
  tool-blender: "#b3610a"
  tool-krita: "#327bb8"
  tool-material-maker: "#8a5cd1"
  tool-supercollider: "#3a8361"
  tool-surge: "#d04738"
  tool-code: "#5f6370"
  tool-audio: "#2f63b8"
  on-tool: "#ffffff"
  avatar-user: "#39836b"
  avatar-journeyman: "#5d5a54"
  avatar-teammate-a: "#7e5a93"
  avatar-teammate-b: "#3f6a93"
  avatar-teammate-c: "#94573a"
typography:
  title-lg:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: 500
    lineHeight: 1.3
    fontFeature: "'cv11', 'ss01', 'ss03'"
  title-md:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 500
    lineHeight: 1.35
    fontFeature: "'cv11', 'ss01', 'ss03'"
  title-sm:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.35
    fontFeature: "'cv11', 'ss01', 'ss03'"
  title-xs:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.35
    fontFeature: "'cv11', 'ss01', 'ss03'"
  body-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "'cv11', 'ss01', 'ss03'"
  body-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'cv11', 'ss01', 'ss03'"
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'cv11', 'ss01', 'ss03'"
  label-lg:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.3
    fontFeature: "'cv11', 'ss01', 'ss03'"
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: "'cv11', 'ss01', 'ss03'"
  label-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: "'cv11', 'ss01', 'ss03'"
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: "'cv11', 'ss01', 'ss03'"
  kbd:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1
    fontFeature: "'cv11', 'ss01', 'ss03'"
  palette-input:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: "'cv11', 'ss01', 'ss03'"
  code-md:
    fontFamily: JetBrains Mono
    fontSize: 11.5px
    fontWeight: 400
    lineHeight: 1.4
  glyph:
    fontFamily: Inter
    fontSize: 9px
    fontWeight: 600
    lineHeight: 1
    fontFeature: "'cv11', 'ss01', 'ss03'"
rounded:
  xs: 4px
  sm: 6px
  md: 8px
  lg: 10px
  xl: 12px
  2xl: 14px
  full: 9999px
spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "6": 24px
  "8": 32px
  control-sm: 24px
  control-md: 28px
  control-lg: 32px
  row: 32px
  header: 44px
  tabbar: 40px
  sidebar: 224px
  inspector: 360px
  reading: 720px
components:
  app:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
  sidebar:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: "{spacing.sidebar}"
  sidebar-section-label:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  sidebar-new-chat:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 34px
  sidebar-chat-row:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    padding: 6px
  sidebar-chat-row-hover:
    backgroundColor: "{colors.surface-sidebar-hover}"
    textColor: "{colors.on-surface}"
  sidebar-chat-row-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  sidebar-chat-row-preview:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  sidebar-chat-row-preview-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-sm}"
  provider-icon:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    size: 14px
  unread-badge:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 18px
  tab-bar:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    height: "{spacing.tabbar}"
  tab:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
    padding: 10px
  tab-hover:
    backgroundColor: "{colors.surface-sidebar-hover}"
    textColor: "{colors.on-surface}"
  tab-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  tab-count:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.caption}"
  view-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  view-header-subtitle:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
  pending-chip:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: 24px
  message:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-lg}"
    width: "{spacing.reading}"
  message-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  message-user-bubble:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.xl}"
    padding: 10px
  selection-chip:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.accent}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  change-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.xl}"
    padding: 14px
  change-card-meta:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  change-card-selected:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
  inspector:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    width: "{spacing.inspector}"
  inspector-title:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  inspector-kicker:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  inspector-tab:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    height: 34px
  inspector-tab-active:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
  inspector-tab-indicator:
    backgroundColor: "{colors.accent}"
    height: 2px
  inspector-check-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  inspector-check-section:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  inspector-check-attention:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-md}"
  inspector-footer:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    padding: "{spacing.3}"
  composer:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.2xl}"
    width: "{spacing.reading}"
  composer-placeholder:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-lg}"
  context-chip:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  context-chip-selection:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.accent}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  context-add:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  picker:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 26px
    padding: 8px
  picker-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  send-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    size: 30px
  send-button-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  tool-step-block:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 34px
    padding: 12px
  tool-step-block-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface-variant}"
  tool-step-op:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.code-md}"
    height: 30px
  tool-step-duration:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  status-dot-pending:
    backgroundColor: "{colors.status-pending}"
    size: 7px
  status-dot-making:
    backgroundColor: "{colors.status-making}"
    size: 7px
  status-dot-accepted:
    backgroundColor: "{colors.status-accepted}"
    size: 7px
  status-dot-discarded:
    backgroundColor: "{colors.status-discarded}"
    size: 7px
  status-dot-failed:
    backgroundColor: "{colors.status-failed}"
    size: 7px
  status-label-pending:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-md}"
  status-label-accepted:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-accepted-text}"
    typography: "{typography.label-md}"
  status-label-discarded:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
  status-label-failed:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-failed-text}"
    typography: "{typography.label-md}"
  status-label-making:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-making}"
    typography: "{typography.label-md}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-ghost-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  button-small:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
    padding: 8px
  button-large:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-lg}"
    padding: 12px
  icon-button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    rounded: "{rounded.sm}"
    size: "{spacing.control-md}"
  icon-button-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  kbd:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.kbd}"
    rounded: "{rounded.xs}"
    height: 18px
  tag:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  palette:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.palette-input}"
    rounded: "{rounded.xl}"
    width: 640px
  palette-group-label:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  palette-item:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: 38px
  palette-item-selected:
    backgroundColor: "{colors.surface-selected-raised}"
    textColor: "{colors.on-surface}"
  menu:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
    padding: "{spacing.1}"
  menu-item:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.row}"
  menu-item-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  toast:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 38px
  empty-state-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  empty-state-body:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
  app-pane-header:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    height: "{spacing.header}"
  app-pane:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
  pane-divider:
    backgroundColor: "{colors.divider}"
    width: 1px
  hairline:
    backgroundColor: "{colors.line}"
    height: 1px
  hairline-strong:
    backgroundColor: "{colors.line-strong}"
    height: 1px
  progress-track:
    backgroundColor: "{colors.surface-selected}"
    height: 3px
    rounded: "{rounded.full}"
  progress-fill:
    backgroundColor: "{colors.status-making}"
    height: 3px
    rounded: "{rounded.full}"
  well:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  preview-pane:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    width: "{spacing.inspector}"
  preview-stage:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
  preview-stage-hud:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  preview-code:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
  preview-history-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    height: "{spacing.row}"
  preview-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: "{spacing.3}"
  turn-ask:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  turn-ask-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
  review-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-lg}"
  review-empty:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
    padding: 12px
  review-section-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    padding: 12px
  review-row-decided:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "{spacing.row}"
    padding: 12px
  review-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
  review-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 12px
  review-row-thumb:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.sm}"
    width: 56px
    height: 42px
  timeline-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  timeline-day-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  timeline-group-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    height: 28px
  timeline-group-count:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  timeline-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.sm}"
    height: "{spacing.row}"
  timeline-row-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  timeline-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  timeline-row-discarded:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  timeline-row-reverted:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
  timeline-row-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  timeline-details-panel:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: 372px
  timeline-calendar-day:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: 44px
  timeline-calendar-day-selected:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  timeline-calendar-discarded:
    backgroundColor: "{colors.status-discarded}"
    size: 5px
  timeline-stat:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-lg}"
  timeline-stat-label:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  timeline-share-bar:
    backgroundColor: "{colors.on-surface-variant}"
    rounded: "{rounded.full}"
    height: 4px
  new-chat-greeting:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  new-chat-saw:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.code-md}"
  new-chat-idea-chip:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 28px
  new-chat-more:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 24px
  sidebar-addons-row:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 32px
  sidebar-addons-row-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  addon-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    padding: 10px
  addon-row-selected:
    backgroundColor: "{colors.surface-selected-raised}"
    textColor: "{colors.on-surface}"
  addon-row-detail:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  generative-label:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  addon-sends:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  addon-permission-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    padding: 9px
  command-row:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
    rounded: "{rounded.md}"
  import-thumb:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
  team-sync-bar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    height: 48px
  team-graph-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.sm}"
    height: 44px
  team-graph-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  team-graph-section:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
    height: 28px
  team-graph-lane:
    backgroundColor: "{colors.on-surface-muted}"
    width: 1.5px
  team-graph-lane-trunk:
    backgroundColor: "{colors.on-surface-variant}"
    width: 2px
  team-graph-lane-shared:
    backgroundColor: "{colors.status-pending}"
    width: 1.5px
  team-branch-tag:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.code-md}"
    rounded: "{rounded.full}"
    height: 20px
  team-branch-tag-shared:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.code-md}"
    rounded: "{rounded.full}"
    height: 20px
  team-forecast:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
  teammate-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    padding: 8px
  scene-merge-table:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  scene-merge-choice:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  scene-merge-choice-selected:
    backgroundColor: "{colors.surface-selected-raised}"
    textColor: "{colors.on-surface}"
  team-resolution-file:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  team-resolution-result:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  asset-version-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.xl}"
  app-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-md}"
  sidebar-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    width: "{spacing.sidebar}"
  sidebar-section-label-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  sidebar-new-chat-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    height: 34px
  sidebar-chat-row-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.md}"
    padding: 6px
  sidebar-chat-row-hover-dark:
    backgroundColor: "{colors.surface-sidebar-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  sidebar-chat-row-active-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
  sidebar-chat-row-preview-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  sidebar-chat-row-preview-active-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-sm}"
  provider-icon-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    size: 14px
  unread-badge-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.on-primary-dark}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 18px
  tab-bar-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    height: "{spacing.tabbar}"
  tab-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
    padding: 10px
  tab-hover-dark:
    backgroundColor: "{colors.surface-sidebar-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  tab-active-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
  tab-count-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.caption}"
  view-header-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  view-header-subtitle-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
  pending-chip-dark:
    backgroundColor: "{colors.status-pending-soft-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: 24px
  message-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-lg}"
    width: "{spacing.reading}"
  message-meta-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  message-user-bubble-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.xl}"
    padding: 10px
  selection-chip-dark:
    backgroundColor: "{colors.primary-soft-dark}"
    textColor: "{colors.accent-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  change-card-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.xl}"
    padding: 14px
  change-card-meta-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  change-card-selected-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
  inspector-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-md}"
    width: "{spacing.inspector}"
  inspector-title-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
  inspector-kicker-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  inspector-tab-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
    height: 34px
  inspector-tab-active-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
  inspector-tab-indicator-dark:
    backgroundColor: "{colors.accent-dark}"
    height: 2px
  inspector-check-row-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-md}"
  inspector-check-section-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  inspector-check-attention-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.label-md}"
  inspector-footer-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    padding: "{spacing.3}"
  composer-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.2xl}"
    width: "{spacing.reading}"
  composer-placeholder-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-lg}"
  context-chip-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  context-chip-selection-dark:
    backgroundColor: "{colors.primary-soft-dark}"
    textColor: "{colors.accent-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  context-add-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  picker-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 26px
    padding: 8px
  picker-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  send-button-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.on-primary-dark}"
    rounded: "{rounded.md}"
    size: 30px
  send-button-hover-dark:
    backgroundColor: "{colors.primary-hover-dark}"
    textColor: "{colors.on-primary-dark}"
  tool-step-block-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 34px
    padding: 12px
  tool-step-block-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-variant-dark}"
  tool-step-op-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.code-md}"
    height: 30px
  tool-step-duration-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  status-dot-pending-dark:
    backgroundColor: "{colors.status-pending-dark}"
    size: 7px
  status-dot-making-dark:
    backgroundColor: "{colors.status-making-dark}"
    size: 7px
  status-dot-accepted-dark:
    backgroundColor: "{colors.status-accepted-dark}"
    size: 7px
  status-dot-discarded-dark:
    backgroundColor: "{colors.status-discarded-dark}"
    size: 7px
  status-dot-failed-dark:
    backgroundColor: "{colors.status-failed-dark}"
    size: 7px
  status-label-pending-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.label-md}"
  status-label-accepted-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-accepted-text-dark}"
    typography: "{typography.label-md}"
  status-label-discarded-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
  status-label-failed-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-failed-text-dark}"
    typography: "{typography.label-md}"
  status-label-making-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-making-dark}"
    typography: "{typography.label-md}"
  button-primary-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.on-primary-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-primary-hover-dark:
    backgroundColor: "{colors.primary-hover-dark}"
    textColor: "{colors.on-primary-dark}"
  button-secondary-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-secondary-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  button-ghost-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
    padding: 10px
  button-ghost-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  button-small-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
    padding: 8px
  button-large-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.on-primary-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-lg}"
    padding: 12px
  icon-button-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    rounded: "{rounded.sm}"
    size: "{spacing.control-md}"
  icon-button-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  kbd-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.kbd}"
    rounded: "{rounded.xs}"
    height: 18px
  tag-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  palette-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.palette-input}"
    rounded: "{rounded.xl}"
    width: 640px
  palette-group-label-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  palette-item-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: 38px
  palette-item-selected-dark:
    backgroundColor: "{colors.surface-selected-raised-dark}"
    textColor: "{colors.on-surface-dark}"
  menu-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
    padding: "{spacing.1}"
  menu-item-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.row}"
  menu-item-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  toast-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 38px
  empty-state-title-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
  empty-state-body-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-md}"
  app-pane-header-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    height: "{spacing.header}"
  app-pane-dark:
    backgroundColor: "{colors.viewport-dark}"
    textColor: "{colors.on-viewport}"
  preview-pane-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    width: "{spacing.inspector}"
  preview-stage-dark:
    backgroundColor: "{colors.viewport-dark}"
    textColor: "{colors.on-viewport}"
  preview-stage-hud-dark:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  preview-code-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.code-md}"
  preview-history-row-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    height: "{spacing.row}"
  preview-card-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: "{spacing.3}"
  turn-ask-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
  turn-ask-label-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
  review-header-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-lg}"
  review-empty-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-md}"
    padding: 12px
  review-section-title-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
    padding: 12px
  review-row-decided-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "{spacing.row}"
    padding: 12px
  review-row-selected-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
    rounded: "{rounded.md}"
  review-row-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 12px
  review-row-thumb-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-dark}"
    rounded: "{rounded.sm}"
    width: 56px
    height: 42px
  timeline-header-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  timeline-day-title-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
  timeline-group-header-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-sm}"
    height: 28px
  timeline-group-count-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  timeline-row-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.sm}"
    height: "{spacing.row}"
  timeline-row-hover-dark:
    backgroundColor: "{colors.surface-hover-dark}"
    textColor: "{colors.on-surface-dark}"
  timeline-row-selected-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
  timeline-row-discarded-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-md}"
  timeline-row-reverted-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-md}"
  timeline-row-meta-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  timeline-details-panel-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    width: 372px
  timeline-calendar-day-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: 44px
  timeline-calendar-day-selected-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  timeline-calendar-discarded-dark:
    backgroundColor: "{colors.status-discarded-dark}"
    size: 5px
  timeline-stat-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-lg}"
  timeline-stat-label-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
  timeline-share-bar-dark:
    backgroundColor: "{colors.on-surface-variant-dark}"
    rounded: "{rounded.full}"
    height: 4px
  new-chat-greeting-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
  new-chat-saw-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.code-md}"
  new-chat-idea-chip-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 28px
  new-chat-more-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 24px
  sidebar-addons-row-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 32px
  sidebar-addons-row-active-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
  addon-row-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    padding: 10px
  addon-row-selected-dark:
    backgroundColor: "{colors.surface-selected-raised-dark}"
    textColor: "{colors.on-surface-dark}"
  addon-row-detail-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.body-sm}"
  generative-label-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  addon-sends-dark:
    backgroundColor: "{colors.status-pending-soft-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  addon-permission-row-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    padding: 9px
  command-row-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.code-md}"
    rounded: "{rounded.md}"
  import-thumb-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
  team-sync-bar-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    height: 48px
  team-graph-row-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.sm}"
    height: 44px
  team-graph-row-selected-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
  team-graph-section-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    typography: "{typography.caption}"
    height: 28px
  team-graph-lane-dark:
    backgroundColor: "{colors.on-surface-muted-dark}"
    width: 1.5px
  team-graph-lane-trunk-dark:
    backgroundColor: "{colors.on-surface-variant-dark}"
    width: 2px
  team-graph-lane-shared-dark:
    backgroundColor: "{colors.status-pending-dark}"
    width: 1.5px
  team-branch-tag-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.code-md}"
    rounded: "{rounded.full}"
    height: 20px
  team-branch-tag-shared-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.status-pending-text-dark}"
    typography: "{typography.code-md}"
    rounded: "{rounded.full}"
    height: 20px
  team-forecast-dark:
    backgroundColor: "{colors.status-pending-soft-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
  teammate-row-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    padding: 8px
  scene-merge-table-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  scene-merge-choice-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  scene-merge-choice-selected-dark:
    backgroundColor: "{colors.surface-selected-raised-dark}"
    textColor: "{colors.on-surface-dark}"
  team-resolution-file-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-md}"
  team-resolution-result-dark:
    backgroundColor: "{colors.viewport-dark}"
    textColor: "{colors.on-viewport}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  asset-version-card-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.xl}"
  pane-divider-dark:
    backgroundColor: "{colors.divider-dark}"
    width: 1px
  hairline-dark:
    backgroundColor: "{colors.line-dark}"
    height: 1px
  hairline-strong-dark:
    backgroundColor: "{colors.line-strong-dark}"
    height: 1px
  progress-track-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    height: 3px
    rounded: "{rounded.full}"
  progress-fill-dark:
    backgroundColor: "{colors.status-making-dark}"
    height: 3px
    rounded: "{rounded.full}"
  well-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  thumbnail-label:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.caption}"
    rounded: "{rounded.xs}"
    height: 20px
  avatar-user:
    backgroundColor: "{colors.avatar-user}"
    textColor: "{colors.on-tool}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: 24px
  avatar-teammate-a:
    backgroundColor: "{colors.avatar-teammate-a}"
    textColor: "{colors.on-tool}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: 24px
  avatar-teammate-b:
    backgroundColor: "{colors.avatar-teammate-b}"
    textColor: "{colors.on-tool}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: 24px
  avatar-teammate-c:
    backgroundColor: "{colors.avatar-teammate-c}"
    textColor: "{colors.on-tool}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: 24px
  avatar-journeyman:
    backgroundColor: "{colors.avatar-journeyman}"
    textColor: "{colors.on-tool}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    size: 24px
  tool-glyph-godot:
    backgroundColor: "{colors.tool-godot}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-blender:
    backgroundColor: "{colors.tool-blender}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-krita:
    backgroundColor: "{colors.tool-krita}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-material-maker:
    backgroundColor: "{colors.tool-material-maker}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-supercollider:
    backgroundColor: "{colors.tool-supercollider}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-surge:
    backgroundColor: "{colors.tool-surge}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-code:
    backgroundColor: "{colors.tool-code}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  tool-glyph-audio:
    backgroundColor: "{colors.tool-audio}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
---

# Joinery

## Overview

Joinery is a desktop studio where you make a game by talking to it. You pick something in your Godot project, tell Journeyman what to change, the work happens in the real tools (Godot, Blender, Krita, Material Maker, SuperCollider, Surge XT), and every result comes back as a change you **Accept** or **Discard** with a before/after.

The interface is design direction **v2 Conversation**, with these choices from the option board (`design/v2-options`):

| Decision | Choice | Effect |
|---|---|---|
| Accent and surface tone | D, monochrome | The chrome is greyscale. The game art and the four status colours carry all the colour. |
| Density | B, default | 13px UI, 13.5px messages, tight but not cramped. |
| Change card | B, medium | After-image thumbnail beside the title, meta and Accept/Discard. |
| Inspector | A, tabs | Change / Files / Tools tabs, Accept/Discard pinned at the bottom. |
| Sidebar | C, chats only | The sidebar lists chats. Chat, Review, Assets, Godot and Timeline are tabs in a top bar. |
| Godot pane | B, right of chat | The docked app pane takes the inspector's column. You accept from a bar over the scene. |
| Composer | C, rich context | Context chips, a tool picker and an agent picker sit around the text area. |
| Tool steps | B, block per tool | One collapsible block per tool used, each op on its own line. |
| Team | A, Team tab with a branch graph | Teammates, sync and shared branches live in a Team tab; its feed is a git graph with branches as lanes. |

The feel is a well-kept workbench: calm, dense and keyboard-first: hairline borders, quiet greys, one strong colour per screen at most, and motion that explains what changed. The product is the user's game, so the chrome should get out of its way.

## Colors

The palette is a graphite ramp warmed a few degrees toward bench wood (saturation under 4%, so no surface reads as a colour), with semantic status colours and one accent, brass, taken from the Joinery mark (the selection corners and butterfly key in `release/icon/joinery.svg`, #E6B66B on charcoal #1F1D1A). Every colour has a light value (unsuffixed token) and a dark value (`-dark` suffix). Dark is the default theme. Both are always shipped, and the user picks in Settings or with ⌘K → "Toggle theme".

- **Brass (`accent` #8A5F22 / `accent-dark` #E6B66B):** the one accent. It marks what is yours to decide: the scribe line on the selected change, the inspector tab underline, focus rings, the current selection chip, and the pending status, which is the same brass. It covers a few percent of a screen at most. Never a fill behind text larger than a chip, never a gradient.
- **Ink (`primary` #1B1C22 / `primary-dark` #EDEDED):** the single action colour. Primary buttons, the send button, the unread badge, the active inspector tab underline. In dark mode it inverts to near-white with near-black text (`on-primary-dark`).
- **Surfaces:** `surface` is the reading area, `surface-sidebar` the chats list and tab bar, `surface-raised` cards, inspector, composer, menus and the palette, `surface-sunk` wells, keycaps and context chips. Hover and selected states (`surface-hover`, `surface-sidebar-hover`, `surface-selected`, `surface-selected-raised`) are the opaque results of the translucent overlays the app uses (`rgba(18,20,30,.045/.075)` light, `rgba(255,255,255,.045/.075)` dark). Implementations may keep the overlays as long as the result matches.
- **Text:** `on-surface` for content, `on-surface-variant` for secondary text and icons, `on-surface-muted` for metadata, timestamps and placeholders. Never go lighter than `on-surface-muted` for text.
- **Lines:** `line` (hairlines inside panels), `line-strong` (control and card borders), `divider` (between panes, including the app-pane edge, which must read against the dark viewport in both themes).
- **Status:** the only hues in the chrome.
  - `status-pending` (brass, the accent): waiting for you.
  - `status-making` (grey): being made right now.
  - `status-accepted` (green): in the project.
  - `status-discarded` (grey): thrown away, files restored.
  - `status-failed` (red): a tool or check failed.
  - The base status colours are for dots, rings and icons (3:1 against their surface). Status **text** uses the `-text` variants, which reach 4.5:1 in light mode.
  - `status-pending-soft` is the tint behind the "N to review" chip.
- **Tools:** each tool keeps a recognisable colour for its 16px glyph (`tool-godot`, `tool-blender`, `tool-krita`, `tool-material-maker`, `tool-supercollider`, `tool-surge`, `tool-code`, `tool-audio`). They are darkened enough to carry white 9px letters at 4.5:1. They appear only where a tool is named.
- **Viewport:** stays a true neutral grey in both themes, unlike the warm chrome, because the user judges their game's colours against it. `viewport` is the background behind the docked app pane. `on-viewport` is the colour of its HUD text.

### Changes from `app/src/lib/theme.css` (as of 2026-11-29)

These tokens differ from theme.css on purpose, because the theme.css values fail WCAG AA:

| Token | theme.css | DESIGN.md | Why |
|---|---|---|---|
| `--text-3` light | #6F717C | `on-surface-muted` #62646E | 4.37:1 on the sidebar, 4.11:1 on sunk, 3.75:1 on a selected sidebar row |
| `--pending` light, used as text | #B7791F | `status-pending-text` #905F18 | 3.64:1 on white, 3.03:1 on the pending chip |
| `--ok` light, used as text | #2F9E5B | `status-accepted-text` #27824B | 3.41:1 on white |
| `--bad` light, used as text | #D14B4B | `status-failed-text` #C24444 | 4.36:1 on white |
| `--muted` dark | #7C7E88 | `status-discarded-dark` #7F818A | 4.44:1 on raised |
| `--muted` light, used as text | #8A8C96 | use `on-surface-muted` | 3.35:1 on white (fine for the discarded icon, not for text) |
| Tool glyphs | #478CBF, #E87D0D, #3A8FD6, #3F8F6A, #D6493A | #3E7AA7, #B3610A, #327BB8, #3A8361, #D04738 | white letters at 2.85–4.31:1 |
| `.av.me` | #3D8B72 | `avatar-user` #39836B | 4.09:1 |

## Typography

One family, **Inter**, with `cv11`, `ss01` and `ss03` on: single-storey a, open digits, a calmer feel. **JetBrains Mono** appears only for file paths, ops and code (`code-md`). Numbers that change or line up (counts, times, sizes) use `font-variant-numeric: tabular-nums`.

- **Titles:**
  - `title-lg` (20/500) for a view's one big statement, e.g. "4 waiting for you".
  - `title-md` (15/500) for inspector and empty-state titles.
  - `title-sm` (14/500) for the view header.
  - `title-xs` (14/500) for change-card titles.
- **Body:** `body-lg` (14/400, 1.55) for messages and the composer. `body-md` (13/400) is the UI base. `body-sm` (12/400) is for previews and meta.
- **Labels:** `label-lg` and `label-md` (13/500) for chat-row titles, buttons, tabs and menu items. `label-sm` (12/500) for small buttons and chips. `caption` (12/500) for section labels, counts and badges. `kbd` (11/500) for keycaps.
- **Glyph:** `glyph` (9/600, no tracking) only inside 16px tool glyphs.

One scale: 11, 12, 13, 14, 15 and 20px, nothing in between (no 10.5, 11.5, 12.5 or 13.5). Two weights, 400 and 500; hierarchy comes from size and colour, not weight, so 600 appears only in the 9px tool-glyph letters and 700 not at all. No negative letter spacing below 16px, and none on the 20px titles either. No italics for emphasis. No ALL CAPS or tracked labels, including the blueprint sketches in the new-project wizard.

## Layout

The window is three columns: **sidebar (chats) · centre (tab bar + view) · right column (inspector, an asset preview, or the docked app pane in the Godot view)**.

- **Sidebar:** `spacing.sidebar` 224px (248px above 1440px). It holds only the workspace switcher, a New chat button, an Add-ons row (`sidebar-addons-row`) directly under New chat, and the chat list. Each chat row shows its provider icon, title, status and last line.
- **Centre:** a 40px top tab bar (`spacing.tabbar`: Chat · Review · Assets · Godot · Timeline, with search ⌘K at the right). Below it is a 44px view header (`spacing.header`), then the view. Messages and the composer sit in a centred 720px reading column (`spacing.reading`).
- **Team tab:** only once the project has a shared remote, Team sits after Timeline in the tab bar. Until then "Share with a team…" lives in the project menu (the workspace switcher) and in Settings → Sharing, and opens the add-a-remote dialog. Its count, in `tab-count`, is the number of commits to pull plus branches shared for your review.
- **Inspector:** `spacing.inspector` 360px (392px above 1440px). In the Godot view the app pane takes this column and widens to 46% of the window, minimum 420px.
- **Spacing:** a 4px base with steps 4, 8, 12, 16, 24 and 32 (`spacing.1`–`spacing.8`). Control heights are 24 (`control-sm`), 28 (`control-md`) and 32 (`control-lg`). List and menu rows are 32px (`row`). Group related items with spacing first and borders second.
- **Responsive:** built for 1280–1920 wide. Below 1440 the side columns step down (224 / 360) and the card thumbnail shrinks from 200 to 168px.

## Elevation & Depth

Depth comes from **tonal layers and hairlines** first, shadows second.

- Level 0: `surface` and `surface-sidebar`, flat.
- Level 1: `surface-raised` with a `line-strong` border and `shadow-sm` (0 1px 2px). Used for cards, buttons and the New chat button.
- Level 2: the composer and a hovered change card get `shadow-md` (0 4px 12px + 0 1px 3px).
- Level 3: menus, popovers, the palette and toasts get `shadow-lg` (0 16px 48px + 0 2px 8px, stronger in dark). The scrim behind the palette is `rgba(20,22,30,.28)` light and `rgba(0,0,0,.45)` dark.
- Focus is always a 2px `accent` outline with a 1px offset, never only a colour change.

## Shapes

The corners are soft and engineered. Inner radius = outer radius − padding.

- `rounded.xs` 4px: keycaps, tool glyphs, thumbnail labels, inline code.
- `rounded.sm` 6px: buttons, chips, pickers, tabs, menu and palette items.
- `rounded.md` 8px: chat rows, tool-step blocks, check lists, toasts, the send button.
- `rounded.lg` 10px: menus and popovers.
- `rounded.xl` 12px: change cards, the palette, user message bubbles.
- `rounded.2xl` 14px: the composer.
- `rounded.full`: badges, tags, the pending chip, avatars and status dots.

Icons are one set: 16px (14px small), 1.5 stroke, round caps and joins. Status is shown as Linear-style 14px circles: dashed for pending, spinning arc for making, filled check for accepted, slashed for discarded, and a filled ring with a cross for failed.

## Motion & Micro-interaction

Motion confirms what happened and never decorates. The DESIGN.md token schema has no motion group yet, so these values are normative here and appended by hand to `design/tokens.css`.

| Token | Value | Use |
|---|---|---|
| `motion.duration-fast` | 120ms | hover, colour, press |
| `motion.duration-medium` | 160ms | popovers, palette fade, tab ink |
| `motion.duration-slow` | 200ms | entrances, expand/collapse, drawers |
| `motion.duration-exit` | 140ms | exits, about 20% shorter than entrances |
| `motion.ease-out` | `cubic-bezier(.16, 1, .3, 1)` | entrances |
| `motion.ease-in-out` | `cubic-bezier(.65, 0, .35, 1)` | moves and exits |
| `motion.stagger` | 30ms | list rows settling in, capped at 12 rows |
| `motion.press-scale` | 0.97 (icon buttons 0.94) | press feedback |
| `motion.popover-from-scale` | 0.95 | popovers and palette entrance |

- **Enter:** ease-out, rising 3–4px into place. Popovers and the palette start at scale .95 from their trigger and fade in over 160–200ms. Never bounce.
- **Exit:** 20% shorter with ease-in-out. A decided row slides 12px right and collapses in 140ms.
- **Press:** scale .97 while held, with no tween during the hold.
- **Decide:** Accept and Discard are optimistic. The row leaves right away, a toast offers Undo (Z) for about 4s, and the inspector moves to the next pending change. In the Review view the next waiting change is selected.
- **Live work:** a "being made" item shows a slow shimmer and a progress bar easing over 600ms. The status ring spins at 1.6s per turn. Nothing loops unless it is live.
- **Hover:** a colour or surface step only. Cards and thumbnails never scale on hover (the asset grid's 1.03 zoom goes).
- **Tabs:** the inspector tab underline slides between tabs (200ms ease-in-out) rather than jumping.
- **Reduced motion:** every animation and transition drops to 1ms when `prefers-reduced-motion` is set.

## Voice & Content Strategy

Joinery talks like a calm collaborator who knows the tools, never like a system log.

- **Plain and short.** Labels are 1–3 words, messages one or two sentences. Say what happened and what the user can do next.
- **Sentence case everywhere:** "Open existing project", "Show in file manager", "Remove from projects". Never Title Case.
- **One word per idea:**
  - A unit of work is a **change**, never a "transaction", "diff" or "patch".
  - The two decisions are **Accept** and **Discard**, never "Approve", "Reject" or "Apply".
  - Undoing an accepted change later is **Revert**. Undoing a decision you just made is **Undo**.
  - The agent is **Journeyman**. The tools keep their real names.
  - Sharing words are git's own, kept short: **Pull** and **Push** (with counts: "Pull 3"), **Fetch**, a **branch**. Pushing a branch for teammates to look at is **Share for review**; a chat that keeps its changes apart is **Work on a branch** (opt-in). Taking a teammate's shared branch is **Accept into main** (or the branch's name). A file both people changed offers **Use Mira's** / **Keep mine**, and a scene node **Yours** / **Mira's** / **Mix**. Never "force", "rebase", "conflict markers" or "ours/theirs" in primary UI.
  - An add-on is **installed**, **turned on/off** and **removed**. A generative add-on's call is **allowed from your terminal**, never "approved" in the app: the app shows the command and the user runs it.
- **Status words:** Waiting for you · Being made · Accepted · Discarded · Failed.
- **Name the real thing.** "Beehive model, bee buzz and remade claw hammer", not "3 assets updated". Use file names and tool names where they help.
- **No jargon.** No "MCP", "provenance gate", "lockfile", "op log" or "recipe" in primary UI. Those words can appear in Details, with a plain explanation beside them.
- **Errors say what failed and what to try:** "Blender closed before the export finished. Try again?" Don't blame, and don't print stack traces in the main UI.
- **Empty states** give one line of what this is and one action: "Nothing waiting. Ask Journeyman for the next thing." Where a list sits below (Review), that line is the whole empty state: no heading repeats it. A new chat is the exception: a greeting and ideas (see New chat).
- **Greetings** are one short line, no exclamation beyond "Hello!" and no name of the user: "Good evening", "Back to Yard Day?". A light question is fine ("Back to Yard Day?", "Working late?"); never one that needs an answer, and never "Welcome back, creator!".
- **Ideas** start with a verb and name the real thing: "Add a pickup sound to the push mower", not "Sound improvements". A retry says what it retries: "Try again: …".
- **Punctuation:** no full stop on labels, buttons, empty-state lines or single-line hints ("No chats yet", "Nothing to note", "Pick a change to see it here", "Ask Journeyman for the next thing"). Use full stops only in text of two or more sentences. Group labels take no ellipsis ("Go to", not "Go to …"). Default names are sentence case too ("New game", not "New Game Project"). Use the ellipsis character (…) only for commands that open a dialog: "Open folder…".
- **Keys** are shown as keycaps (`kbd`), e.g. A to accept, D to discard, Z to undo, ⌘K for commands.

## Components

Each component exists in a light form and a `-dark` form with the same shape tokens. Hover, active and selected variants follow the `-hover`, `-active` and `-selected` naming.

- **Sidebar chat row (`sidebar-chat-row`):**
  - 6px padding, `rounded.md`.
  - The row is a grid: provider icon (`provider-icon`, 14px mask in `on-surface-variant`), then the title in `label-lg`, then the unread badge (`unread-badge`) or status at the right.
  - The second line is the last message in `body-sm`, `on-surface-muted`.
  - Hover uses `surface-sidebar-hover` and the current chat uses `surface-selected`.
- **Top tab bar (`tab-bar`, `tab`):** 40px on `surface-sidebar`. Tabs are 28px high with 10px padding in `label-md`. The current tab is `surface-selected` + `on-surface`. Review shows its pending count in `tab-count` (`status-pending-text`).
- **View header (`view-header`):** 44px, title in `title-sm`, subtitle in `on-surface-muted`. The pending chip (`pending-chip`) jumps to Review.
- **Message (`message`), document style:**
  - No bubbles. Each turn opens with the user's request as a quoted block (`turn-ask`, `title-md`, a 2px `line-strong` rule on the left) under a "You asked · time" label (`turn-ask-label`).
  - Journeyman's work follows as the turn body in `body-lg`.
  - Turns are separated by a `line` hairline with 24px above and below.
  - No avatars and no names on messages: this is a conversation with one agent, not between people. Tool steps (`tool-step-block`) and change cards sit inline in the reply, unchanged.
- **Change card (`change-card`):**
  - Laid out as a grid: a 200px after-image thumbnail with an "After" `thumbnail-label`, then the body (14px padding).
  - The body holds the status, the title in `title-xs`, meta (`change-card-meta`: id · N files · tools) and Accept (`button-small` primary) / Discard (`button-small`).
  - The card has a `line-strong` border and `shadow-sm`. Hover raises it to `shadow-md`. When selected, the border stays `line-strong` and the card carries the scribe line (see Signature) instead of a ring.
  - Once decided, the buttons become a status label.
  - It appears in the chat. The Review view shows changes with its own components (below).
- **Review view (`review-*`):**
  - The change card above is the chat's. The Review view lists changes as rows, with its own `review-*` components.
  - A `review-header` ("3 waiting for you", `title-lg`) shows only while something waits, with the J K A D Z keycaps at its right; the keys' words are in its tooltip and the ⌘/ sheet. Accept and Discard buttons carry "(A)" and "(D)" in their tooltips.
  - Nothing waiting is one `review-empty` line, "Nothing waiting. Ask Journeyman for the next thing.", with no heading, icon or keys.
  - A change's status shows once: one status mark (the 14px status ring) before its title, with the status words and how it was decided in the mark's tooltip. No second "Accepted" label.
  - No loose meta: no id hash and no file count on a row. Tools show as their app icons (`tool-glyph`, the app's own icon when installed). The id, files and tools are in the inspector.
  - A picture shows only when a real one exists (a capture, a model render or a picture file). Without one there is no thumbnail at all: no generic file icon, no lone tool logo.
  - Decided changes are `review-row-decided` rows: 32px, the status ring, the title in `on-surface-variant` and the time.
  - One edge: the header, the section titles (`review-section-title`) and the rows share the column's left and right edge, with text 12px in.
  - The selected row is `review-row-selected`. J/K move it, A/D decide it, Z undoes.
- **Review list (`review-row`):**
  - Linear-style: one `review-row` per change, 44px, in the 720px reading column. Waiting changes come first, then "Recently decided" (the last 8).
  - A row is the status ring, the title (`title-xs`) with the request it came from in `body-sm` under it, the tools' app icons and the time at the right.
  - A `review-row-thumb` (56 x 42, `rounded.sm`) sits before the tools only when the change has a real picture; it opens the preview.
  - On the selected or hovered row the time gives way to Discard and Accept (`button-small`), fading in over 120ms.
- **Inspector (`inspector`):**
  - A kicker (status · id · chat) and a `title-md` title.
  - Tabs (`inspector-tab`, 34px, 18px gap) with a sliding 2px brass `inspector-tab-indicator`.
  - Change tab: before/after slider, summary and checks (see Checks below). Files tab: mono paths, file name in `on-surface`, and Added/Changed/Deleted as status text. Tools tab: tool glyph, name, op count and a bar.
  - Footer (`inspector-footer`): a full-width `button-large` Accept and a 32px Discard.
- **Checks (Change tab):**
  - Grouped by meaning, never one labelled row per source. No table, no per-row label column, no hairline boxes.
  - At the top, one line for the reviewer's verdict with one status icon (`status-pending` warn when the review didn't finish, a slashed circle when it was skipped, a check when it reviewed with something to say). It shows only when it adds information: "reviewed" alone adds no line; the reviewer's message ("ran out of time, so this opened without its notes") is the line.
  - Groups, in order: **Needs your eye** (warnings, not as asked, blocking notes, unchecked, unplayed; a 14px `status-pending` warn icon), **Assumptions** (what the agent guessed), **Notes** (the reviewer's notes, no icon), **How it was kept** (auto-accept, once). Empty groups are hidden.
  - Rows (`inspector-check-row`) are `body-md` and wrap at the inspector's full width. Each icon is centred on its row's first line, never on the middle of a long note. A kind of line worth naming ("Not as asked:") leads the text in `inspector-check-attention`.
  - The same sentence from two sources shows once: a guess the auto-accept notes repeat as "Guessed: …" is one assumption. Source prefixes ("Guessed:", "Warning:", "Note:") are dropped before comparing.
  - A group longer than three items shows the first three and "Show all (n)".
  - Each group has a quiet header (`inspector-check-section`, `caption`) and a plain list, 6px between items, 14px between groups. Items that don't need the eye carry a 4px muted dot so every text starts on one column.
- **App pane (`app-pane`, `app-pane-header`):**
  - The docked Godot window (or another tool's window) sits on `viewport`. A 44px `app-pane-header` on `surface-sidebar` holds the scene name, transform tools and Play (F5).
  - Its edge is a `pane-divider`.
  - The selected pending change floats as a bar over the scene with Discard and Accept.
- **Asset preview (`preview-pane`):**
  - Choosing a file (an asset card, a change's Files tab, the picture on a change card) shows it in the right column in place of the inspector. Close returns to the inspector.
  - The `preview-stage` fills the whole column on `viewport`. Close (`icon-button` on `preview-stage-hud`) floats top left, "Open in <App>" (`button-primary`, split with a `menu` when the file opens in more than one tool) floats top right.
  - A `preview-card` (`rounded.lg`, `line-strong` border, `shadow-lg`) sits 10px from the bottom: its header row shows the kind and file name and folds the card; open, it holds the joinery.lock details and the changes that touched the file (`preview-history-row`).
  - Models orbit in a neutral studio with wireframe; images zoom with an RGBA/R/G/B/A channel switch; sounds show a waveform with Play, never autoplay; materials light a sphere next to their maps; scenes and scripts are coloured read-only `preview-code`. HUD controls use `preview-stage-hud` and sit below the floating Open button.
- **Add-ons hub (`addon-row`, `generative-label`, `addon-sends`, `addon-permission-row`, `command-row`, `import-thumb`), layout B:**
  - Opened from the sidebar's Add-ons row (`sidebar-addons-row`, 32px, 16px puzzle-piece icon, under New chat; `sidebar-addons-row-active` while the hub is open). The row shows a count in `status-pending-text` only while an installed add-on needs the user: an update to review, or one not set up on this computer.
  - The centre shows a view header ("Add-ons", "N installed · N available", a search field with `/`) above filter chips (All · Installed · Libraries · Tools · Generative, each with a count) and a `line`-bordered list of `addon-row`s: a 32px glyph, the name in `label-lg`, one line of detail (`addon-row-detail`), then the kind `tag` (or `generative-label`) and an On/Off status dot. A generative row's detail line says what it sends, to whom and its cost. The selected row is `addon-row-selected`. Below the list: "Community add-ons aren't vetted by Joinery. Only you install, turn on or remove them."
  - The right column is the inspector pattern for the selected add-on: kicker (kind · installed or not), `title-md` name, labels (kind or `generative-label`, licence `tag` in `code-md`), tabs Overview · Permissions · Settings with the sliding indicator, and the action pinned in `inspector-footer`: Install in <project> (`button-large` primary), or Browse library / Turn off / Remove for an installed one, with "Not vetted by Joinery · sha256 …" under it.
  - Permissions tab: for a generative add-on, an `addon-sends` box first (Sends · To · Cost, `status-pending` 1px border), then the `addon-permission-row` list: runs a generative model (pending icon), hosts it contacts (mono), whether Journeyman can call it and which tools stop each time, files it writes (mono globs), keys it needs ("kept privately on this computer, never in the project"). Last, a `command-row` with one line of `code-md` and Copy: `joinery approve generation <server>/<tool> --by <name>`, introduced by "To allow one call, run this in your own terminal:". There is no button that approves.
  - Settings tab: one field per manifest setting. Secrets are password fields that never show a saved value ("Saved" + Replace).
  - Library import: the centre becomes the library's search (header with back to Add-ons, search field, filter chips) over a 3-column grid of `import-thumb`s (real preview, name, licence `tag`, a checkbox when chosen, selected = `primary` border and 1px ring). The right column becomes the import summary: chosen items with licence, Into (mono folder), Recorded as "Your import", Credit (the line that goes to CREDITS.md for CC-BY items), Source (the item's page), and "Journeyman can use imported files, but can't search or download from this library." Footer: Import N (`button-large` primary) and Clear.
  - The `generative-label` is a 20px pill with a 1px `status-pending` border, `status-pending-text` words and a 12px half-filled circle icon, reading "Generative". It appears only in the Add-ons hub, never filled, never animated, never the region's primary action.
- **Composer (`composer`):**
  - `surface-raised`, `rounded.2xl`, `line-strong` border, `shadow-md`. On focus the border tints toward `primary` and gains a 3px `primary-soft` ring.
  - The top row holds context chips: `context-chip-selection` for the current selection, `context-chip` for files, and a dashed `context-add`.
  - The text area is `body-lg`.
  - The bottom bar holds pickers (`picker`, 26px: "Tools: auto" with stacked glyphs, and the agent), the "↵ send" hint and the 30px `send-button`.
- **Tool step block (`tool-step-block`):**
  - One per tool used, 34px header: tool glyph, "Blender · beehive.blend", op count, chevron.
  - Expanded, it shows ops as 30px rows: green check, op in `code-md`, duration in `caption`, each with a `line` top border.
  - Consecutive blocks stack with 8px gaps inside the message indent.
- **Timeline (`timeline-*`):** how the project changed over time.
  - **Layout:** a 44px `timeline-header` (title, "N changes · all time", the range `seg`, Hide change, Refresh), then two columns: the chosen day's list on the left (up to 920px, centred) and a 372px `timeline-details-panel` on `surface-sidebar` at the right, with a `line` rule on its left. Below 760px of view width the panel moves above the list.
  - **Data, all real:** every decided change from the change history (accepted, discarded and reverted) and every timeline entry with no change record (`joinery timeline list`), newest first. A timeline entry a change made or reverted folds into that change. Tools come from the change record, or from its files' extensions when it names none; areas are the top-level folders (`game/`, `art/`, `audio/`…) of the files it lists; "Assets made" counts joinery.lock items whose files an accepted change created, per owning tool.
  - **The list:** it opens on the latest day with changes. A `timeline-day-title` ("Saturday 28 November"), a muted line of that day's numbers (changes · accepted · discarded · reverted · files changed) and an "Every day" button, then the day's changes. "Every day" lists the whole range, grouped Today · Yesterday · This week · Earlier; each `timeline-group-header` (28px, `label-sm`, `line` rule below) shows its count in `timeline-group-count`, and empty groups are left out.
  - **Rows (`timeline-row`, 32px, `rounded.sm`):** the status icon, the title in `label-lg`, tags (not played, a teammate's name), up to four 16px tool glyphs (the app's own icon when installed), the file count and the date (the time for today) in `timeline-row-meta`. Hover is `timeline-row-hover`; the change open in the inspector is `timeline-row-selected`.
  - **States:** accepted rows use `on-surface` titles; discarded rows drop to `timeline-row-discarded` (`on-surface-variant`, 400); reverted rows use `timeline-row-reverted` (`on-surface-muted`, struck through with a `line-strong` rule), the Revert icon in place of a status circle and a dashed "Reverted" `tag`. Colour stays for state: green only on the accepted circle.
  - **Opening a change:** a row with a change record opens it in the inspector column, which the Timeline otherwise leaves out; clicking it again or "Hide change" closes the column. A bare timeline entry isn't interactive.
  - **The calendar (panel, top):** the months it spans in `label-lg`, then a Monday-first grid of 44px `timeline-calendar-day` cells, one per day of the range, with the date top left and the number of decided changes bottom right. More changes, more ink: four steps of `on-surface` mixed at 6/11/17/24% over the panel, never a hue. A `timeline-calendar-discarded` dot marks a day with discarded changes and a dashed ring one with a revert. The chosen day is `timeline-calendar-day-selected` with a 1px `primary` ring; choosing it again shows every day.
  - **Range:** a `seg` of 7 days · 30 days · All (whole days, today included); it sets the calendar, the list and the numbers.
  - **Numbers (panel, under the calendar):** Accepted, Discarded, Reverted, Files changed (by accepted changes) and Assets made, each a `timeline-stat` over a `timeline-stat-label`. Then By tool (accepted changes per tool, real glyphs), By area (files per top-level folder) and Assets made (per tool): each row a name, a 4px `timeline-share-bar` scaled to the largest row, the count and its share. Under them, one muted line counts the project's assets by joinery.lock origin.
- **Team view (`team-*`, `teammate-row`, `scene-merge-*`, `asset-version-card`), version A:**
  - Everything comes from git: the remote's branches after the last fetch, their tip authors and times, and the change titles in their commits. No accounts, no presence server, no "online" dot; times say when someone last pushed.
  - **Layout:** the 44px view header ("Team", a subtitle such as "main · 4 teammates"), then the `team-sync-bar`, then the graph feed in the centre and the right column. The right column is the teammates list (`teammate-row`: 28px avatar, name, last push time, their branch as a `team-branch-tag` and the titles of their latest changes, then the files locked by a teammate; you are not listed) until a row is chosen; a chosen shared branch opens the inspector pattern (kicker, title, Change · Files · Comments tabs, Accept into main pinned in the footer).
  - **Sync bar (`team-sync-bar`, 48px):** the branch picker, the state in words with an arrow ("Ahead of origin/main", "Behind origin/main", "Ahead and behind origin/main · Pull first, then push", "Up to date with origin/main", "Can't reach origin"), Fetch (`button-ghost`), and one `button-primary` that carries the count: Push N when only ahead, Pull N when behind or diverged. The count appears on the button and the tab only, never again in words. When fetched shows once, in the view header's subtitle ("4 teammates · fetched 2 min ago"). There is never a force push, so there is no control for one.
  - **Forecast (`team-forecast`):** before a pull, a teammate's change to a file you also changed is said once, above the feed: who, which files, and what will happen ("Journeyman settles those two after the pull, and you review the result"), with Show overlap. The strip is a tint with no border. Offline is a plain line with a `line` rule under it. A row it concerns carries only a 14px warn icon, the file in its tooltip.
  - **Graph feed:** newest on top, one `team-graph-row` (44px, like `review-row`) per commit: the graph column, the branch tags at a branch tip, the change title in `title-xs`, a second line with the 20px author avatar, the name and only what the tag and lane don't already say ("merged from sam/bee-buzz", "changes yard.tscn"), then tool glyphs and time. Sections (`team-graph-section`, 28px, a `line` rule) split "On origin, not here yet", "Only on this computer", "Shared for review", "Working on" and the shared history.
  - **Lanes:** vertical, 16px apart, drawn as 1.5px lines (`team-graph-lane`), the trunk 2px (`team-graph-lane-trunk`). Lanes stay grey: people are told apart by their avatars, not by lane colours. The one exception is a branch shared for your review, whose lane is `team-graph-lane-shared` (brass, the pending colour), because it is yours to decide. Commits not pulled yet have dashed nodes on a dashed lane; commits not pushed are hollow; a merge is a ringed dot. Forks curve into the parent lane just above the fork point, merges curve out just below the merge.
  - **Selection:** the selected row carries the scribe line and `team-graph-row-selected`; J/K move, ↵ opens.
  - **Journeyman's merge (`team-resolution-file`, `team-resolution-result`):** files both people changed are settled by Journeyman first and offered as one ordinary change waiting for you ("Settle Mira's beehive remake with yours"), in Team and in Review. While it is being made, the inspector lists each file with its state (check, spinning arc, dashed circle) and "Stop and resolve myself"; "Nothing is committed or pushed until you accept" is the one note. Waiting, each `team-resolution-file` shows the tool glyph and path, three 64px pictures (Yours · Mira's · Result; the result has a 2px `primary` inset ring, `team-resolution-result` labels) and one or two sentences of why, then the checks. The footer is Accept (`button-large` primary, A), Discard (D) and Resolve myself. The sync bar says "Push waits until you decide" and shows no Push button.
  - **Avatars:** teammates use `avatar-teammate-a`/`-b`/`-c` in the order they first appear in the project's history, cycling; you use `avatar-user`, Journeyman `avatar-journeyman`.
  - **Scene merge (`scene-merge-table`, `scene-merge-choice`), when you resolve yourself:** a node tree on `surface-sidebar` marks nodes changed by both (a `status-failed` dot and "both"), by one person (a muted dot and the name), or neither. The chosen node shows a property table (Before · Yours · Mira's), a both-changed cell with a 2px `status-failed` rule on its left and the picked column in `surface-selected`; under it the `scene-merge-choice` segmented control (Yours · Mira's · Mix) and two pictures of the scene. It opens on Journeyman's picks, explained in a `surface-sunk` well ("Journeyman's pick"); you change only what you disagree with.
  - **Asset versions (`asset-version-card`), when you resolve yourself:** two cards side by side on `viewport` stages with real previews (the model orbits, the painting zooms, the sound plays on demand), each with only what differs: author, change title and time. Clicking a card picks it (`primary` border and ring); the footer holds Use Mira's (`button-large` primary), Keep mine and "Back to Journeyman's result". A lock hint, when origin supports file locking, sits above in a quiet strip.
- **Signature, the scribe line:** the change you are deciding carries a 2px brass rule down its left edge, like a marking-gauge line on wood: the selected change card, the Godot pane's accept bar, the selected Review row and the selected Team graph row. It appears nowhere else, and only one item has it at a time. The workspace tile in the sidebar is the dovetail mark, not a letter in a filled square.
- **Status dot (`status-dot-*`):** 7px circles for connection and agent state (pending, making, accepted, discarded, failed). Status labels use `status-label-*`.
- **Buttons:**
  - `button-primary`, `button-secondary` and `button-ghost` at 28px. `button-small` is 24px and `button-large` 32px. All use `rounded.sm` and `label-md`.
  - Secondary buttons have a `line-strong` border and `shadow-sm`.
  - `icon-button` is 28px square.
  - A keycap (`kbd`) can sit inside a button, tinted on primary.
  - Disabled is 50% opacity with no hover.
- **Command palette (`palette`):**
  - 640px, `rounded.xl`, `shadow-lg`, with an optional context tag at the top.
  - A 52px input in `palette-input`.
  - Groups (`palette-group-label`) of 38px items (`palette-item`), each with icon, label and keys. The selected item is `surface-selected-raised`.
  - A footer with ↑↓ / ↵ / esc hints. Opens with ⌘K.
- **Menus and popovers (`menu`, `menu-item`):** `rounded.lg`, 4px padding, 32px items, `shadow-lg`. They open from their trigger at scale .95.
- **Toast (`toast`):** 38px, `rounded.md`, bottom centre, with an Undo button and Z keycap. It leaves after about 4s.
- **Tags, wells, progress:**
  - `tag` is a 20px pill.
  - `well` is a sunk panel for code or logs.
  - `progress-track` / `progress-fill` are 3px.
- **Empty states:** a 16px icon, a `title-md` line and one `body-md` sentence, centred, with at most one button.
- **New chat (`new-chat`):** a new or empty chat has no icon, title or paragraph. It has a greeting in the middle and one line of ideas right above the composer.
  - **Greeting (`new-chat-greeting`, `title-md`, `on-surface`):** short and plain, centred. It varies lightly: "Good morning", "Good afternoon" or "Good evening" by the hour ("Working late?" after 22:00), "Hello!", or the project's name ("Back to Yard Day?"). The same day and project always give the same kind, so it never changes while you look.
  - **Saw (`new-chat-saw`, `code-md` at 11px, `on-surface-muted`):** above the greeting, a four-line ASCII hand saw stroking through a plank with a little sawdust falling. Hand-written frames at about 10 per second. It pauses while the window is hidden, shows its first frame still under reduced motion (the system setting or Settings → Reduce motion), and is hidden from assistive tech. Decoration only: never a progress or status signal.
  - **Ideas (`new-chat-idea-chip`):** one line of 4 round chips, 28px, `line` border, `rounded.full`, `label-md`, 6px apart, at the foot of the 720px column right above the composer. Each is a short, verb-first request with the 14px glyph of the tool that would do the work ("Write the brief's pitch", "Add a hit sound to the fence panel", "Try again: Carry downed friends…"). The chips share the line equally, each no wider than its words; a long idea is cut with an ellipsis and shows in full on hover. The line never wraps. Clicking an idea writes it in the composer and focuses it; nothing is sent.
  - **More ideas (`new-chat-more`, `label-md`, `on-surface-muted`):** at the end of the line; shows the next four and reads the project again.
  - Ideas come in this order: the chat host's offers, the brief and its open features, recent discarded or not-as-asked changes, then assets the game is missing. The sidebar's starting requests fill a short list.
  The Review view is the exception: with its history right below, nothing waiting is a single `review-empty` line on the list's edge.

## Do's and Don'ts

- Do keep colour for meaning: status, tools and the user's game. The chrome stays grey, with brass only on what is yours to decide.
- Do use `primary` for at most one action per region. That's Accept in the inspector footer, Send in the composer.
- Do show the actual thing: real thumbnails, file names, tool names and op lists, not generic icons.
- Do give every interactive element hover, active (scale .97) and a visible focus ring.
- Do make Accept/Discard optimistic, with Undo (Z) in a toast.
- Do use the `-text` status tokens for any status word, and the base status tokens only for dots and icons.
- Do keep the dark and light themes identical in layout and copy. Only token values differ.
- Don't hard-code colours, radii, shadows, durations or font sizes in components. Reference tokens.
- Don't add badges, counts or labels that repeat what's already on screen. A pending change is announced once per region: the Review tab count, the card's status ring and the sidebar badge, not also a header chip beside them.
- Don't put a pill on every row. Per-row facts like "not played" are quiet `on-surface-muted` text in their own column.
- Don't leave a labelled placeholder. A thumbnail or sketch with nothing to show is a plain `surface-sunk` box with no text in it.
- Don't show a change's status twice. One status mark per change; the words go in its tooltip.
- Don't fill a missing picture with a generic icon or a tool logo in a big box. Show a picture only when one exists.
- Don't use Title Case, "transaction", "Reject" or "Approve" anywhere in the UI.
- Don't put generative-AI affordances in the UI. Joinery makes assets by operating real tools. The one exception is the Add-ons hub, which labels generative add-ons so the user can decide about them (`generative-label`, `addon-sends`). Nowhere else (composer, change cards, asset workspace, chat) offers, suggests or promotes generation, and no button approves a generative call: the hub shows the terminal command (`command-row`).
- Don't animate with bounce or overshoot in everyday UI, and don't exceed 200ms for UI transitions (600ms progress easing excepted).
- Don't let text drop below 4.5:1 or interactive boundaries below 3:1 in either theme.
