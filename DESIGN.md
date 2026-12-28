# Design

Recorded from code, not picked. What the app looks like today, so a change does not have to
guess it. There is no chosen direction yet: the token set, theme and component kit are #46 (M7.1). When that lands, it
replaces this file.

The owner confirmed the look of one page, `/admin`, on 2026-12-27 (#137). That is no pick for the
rest of the app.

## Theme

Dark only, on every device. The system's light theme is ignored on purpose (#133): `:root` in
`src/app/globals.css` sets `color-scheme: dark` and one set of values, with no
`prefers-color-scheme` block. Do not add `dark:` variants.

| Token | Value | Use |
|---|---|---|
| `--background` | `#0a0a0a` | Page |
| `--foreground` | `#ededed` | Text |

Everything else is still Tailwind's `zinc` scale written in the components (`bg-zinc-900` cards,
`border-zinc-800` lines, `text-zinc-400` secondary text). #46 turns those into tokens.

Font: `body` in `globals.css` renders Arial. Geist Sans and Geist Mono are loaded in
`src/app/layout.tsx`; only the `font-sans` and `font-mono` classes use them.

## Wallet UI

RainbowKit's `darkTheme()`. Its styles only apply below an element with `data-rk`, which
`WalletSlot` in `src/features/web3/lazy.tsx` sets.
