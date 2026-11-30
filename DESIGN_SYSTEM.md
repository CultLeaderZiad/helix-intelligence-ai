# Helix Intelligence design system

The source of truth is `src/styles/globals.css` (Tailwind v4 `@theme`). This
file describes what is there; if they disagree, the CSS wins and this file is
out of date. One dark theme only, dense and high-contrast, with a single
accent colour.

## Tokens

| Group | Token (Tailwind class stem) | Value | Use |
|---|---|---|---|
| Surface | `bg` | `#09090b` | Page background |
| | `surface` / `surface-2` / `surface-3` | `#111115` / `#18181f` / `#22222b` | Panels, then raised layers (inputs, menus, code) |
| Line | `border` / `border-strong` | `#2a2a35` / `#3f3f4e` | Default border (applied to `*`) / emphasis |
| Text | `text` / `text-muted` / `text-faint` | `#ffffff` / `#cbd5e1` / `#94a3b8` | Body, secondary, hints and metadata |
| Accent | `accent` / `accent-dim` / `accent-wash` | `#d7ff4f` / `#a8c93e` / `rgba(215,255,79,.12)` | The one accent: primary actions, focus, selected state |
| Status | `success` / `warning` / `danger` / `info` | `#4ade80` / `#fbbf24` / `#f87171` / `#60a5fa` | Functional states only, never decoration |
| Type | `font-sans` / `font-mono` | Inter Variable / JetBrains Mono Variable (self-hosted via @fontsource) | UI text / numbers, IDs, code |
| Radius | `rounded-sm` … `rounded-lg` | 2 / 4 / 6 / 8 px | Near-rectangular; larger radii only on marketing cards (ReflectiveCard, Folder) |
| Shell | `spacing-rail` / `rail-collapsed` / `topbar` / `statusbar` | 13.5 / 3.25 / 3 / 1.75 rem | App shell metrics; do not hard-code these sizes |

## Primitives (`src/components/ui`)

- **Layout:** `Panel`, `PanelHeader`, `PanelTitle`, `PanelBody`.
- **Actions:** `Button` (variants in `Button.jsx`), `ConfirmDialog` for anything destructive.
- **Forms:** `Label`, `Input`, `PasswordInput`, `Select`, `Checkbox` (`Field.jsx`). Inputs are 16 px on phones (no iOS zoom), and touch targets are at least 40 px (b0b21a5).
- **Data:** `MetricValue`, `ScoreBar`, `StatBlock` (`Metric.jsx`), `ProgressBar`, `Tag`, `KeyHint`, `InfoTip`.
- **States:** `Skeleton`, `SkeletonRows`, `EmptyState`, `ErrorState` (`States.jsx`). Every async view shows loading, empty and error states, and never fake data.
- **Navigation and helpers:** `PillNav`, `SkipToContent`, `ScrollToTopButton`, `FloatingSupportButton`.
- **Showcase pieces:** `ReflectiveCard` (plan cards), `CardSwap`, `Folder`, `prompt-box` (Ask Helix). These use motion (`motion/react`) and should stay off data-dense screens.

## Rules

1. Use tokens, not hex values, in components (`bg-surface-2`, `text-text-muted`, `border-border-strong`).
2. There is one accent. Status colours are for status only.
3. Arabic and English are both first-class. Use logical properties (`ms-*`, `me-*`, `start`/`end`) and `dir="auto"` on user text, and keep numbers and prices LTR (`formatPrice`).
4. Customer-facing copy never names a data provider (tests in `src/features/discover/__tests__/w9-2.test.jsx`).
5. Accessibility: visible focus, labelled controls, and `SkipToContent` on public pages (landing, pricing, docs).
