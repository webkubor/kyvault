# DESIGN.md — Ky desktop UI

Status: desktop 0.5.0 (2026-12-11) · Owner: `desktop/ui/`
Source of truth: this file + the shipped assets in `desktop/ui/`.

## 1. Scope

Ky desktop is a local credential, clipboard (with secret alerts) and private
collection surface for the **kyvault** CLI. Since 0.4.0 quick notes, web
clipping, idea drafts and share cards live in Social Hub; legacy drafts, shares
and feedback stay listed read-mostly in the private collection. It is **not** the website (`docs/`). The desktop
app is a static vanilla HTML/CSS/JS bundle served inside **Tauri 2**. No
bundler, no build step, no framework, no network calls.

The history and vault use a backend snapshot. The private workspace lists titles and loads one document when the user opens it. The frontend never
holds plaintext secrets, never persists secret data, and never asks for or
reinvents redaction — it only displays what the backend returns.

## 2. Constraints (binding)

No dependencies / no build. Static files only.
No inline JS or CSS, no `unsafe-html`. Handlers are attached in code; all text
is inserted with `textContent`, never `innerHTML`.
No network. `localStorage` holds **only** `ky.lang`, `ky.theme` and `ky.toolbarCollapsed` —
never history, secrets, or clipboard content.

## 3. Architecture

```mermaid
flowchart LR
  B[Backend Rust] <-->|__TAURI__.core.invoke| C[core.js bridge]
  C --> R[render.js]
  C --> A[app.js wiring]
  C --> L[lang.js]
  L --> I[i18n.js data]
  B -- history-changed / app-locked / capture-error --> A
  R --> H[index.html DOM]

  M[Test mock bridge] -.->|window.__TAURI__ before load| C
```

### Files (all < 400 lines)

| File | Role | Lines |
|---|---|---|
| `desktop/ui/index.html` | Page shell + all dialogs, i18n markers | 85 |
| `desktop/ui/styles.css` | Tokens, vibrancy layers, motion | 278 |
| `desktop/ui/core.js` | Bridge, state, DOM helpers, `__kyDiag` | 129 |
| `desktop/ui/i18n.js` | **Data only** — zh-CN + en dictionaries | 330 |
| `desktop/ui/lang.js` | i18n glue (apply / sync / persist) | 76 |
| `desktop/ui/render.js` | List + preview rendering | 297 |
| `desktop/ui/app.js` | Wiring, commands, dialogs, shortcuts | 295 |
| `desktop/ui/logo.png` | Brand mark (parent-provided) | — |

`app.js` uses **top-level await**; `index.html` loads it as
`<script type="module">`. This keeps `window.__TAURI__` (mocked before load in
tests) authoritative when the `desktop` flag is computed.

## 4. Theme + vibrancy tokens

Dark mode uses neutral surfaces: window `#101012`, sidebar `#171719`, content `#1d1d20`, elevated controls and dialogs `#2b2b2f`. The bright green accent `#8ef568` identifies primary actions, focus, and selected items. Opaque surfaces keep wallpaper colours out of the dark palette.

Light mode uses a pale background and a deeper green accent (`#0a6b46`). The sidebar offers system, light and dark appearance. System mode follows `prefers-color-scheme`. Light surfaces can use vibrancy when backdrop blur is available.

macOS chrome: the sidebar reserves 30px at the top for the traffic lights,
   the toolbar title block is `-webkit-app-region: drag`, and every control is
   `-webkit-app-region: no-drag`.

## 5. Motion tokens

```css
--dur-fast: 150ms;  --dur-med: 200ms;  --dur-slow: 260ms;
--ease: cubic-bezier(.22,.61,.36,1);     --ease-out: cubic-bezier(.16,1,.3,1);
```

- View switch / preview mount: `view-in` fade + 4px rise (`--dur-med`).
- Dialog open: `dialog-in` fade + rise + scale (`--dur-med`); backdrop fades
  with `backdrop-in` (`--dur-slow`).
- Buttons: 150ms background/transform; pressed state `scale(.98)`.
- Toolbar collapse: `max-height` + opacity transition (`--dur-med`), chevron
  rotates 180° in sync.
- `prefers-reduced-motion: reduce` collapses all animations/transitions to
  zero and disables the press transform.

## 6. Desktop navigation and detail

- The window opens at 1024×680 and supports 680×480. Recent history, private work and sharing are separate destinations. The sidebar uses a short label plus a monochrome symbol for each destination. Compact windows keep the icons and their accessible names.
- At 940px and above the vault list and the selected credential share the window. Narrow windows open a detail sheet. Returning to the list restores focus to the selected row. The reveal control opens an AppKit sheet, keeping the credential value out of the WebView.
- Private documents display their titles in the list; legacy kinds carry a muted label. Opening a document reveals its text and image. Only private notes can be created; legacy drafts stay editable, shares and feedback are read-only.
- History entries the Rust secret guard flags show only their type (never a line of the value) and offer "Save to vault", which prefills the existing credential dialog.
- These decisions use Apple's [sidebar guidance](https://developer.apple.com/design/human-interface-guidelines/sidebars), W3C's [visible focus guidance](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html) and [interaction motion guidance](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html).

- **Search bar** (Cmd/Ctrl+F): plain Cmd/Ctrl+F focuses the current list’s
  available search field and selects its query. Views without one, open dialogs,
  IME composition and shortcuts with extra modifiers keep native handling.
  The field has a leading glyph. The earlier
  revision put a "搜索" label inline, a ⌘F hint on the right and a capture
  button in the same row, which read as three competing things.
- **Collapsible toolbar**: the chevron collapses the view-title region and
  thins the search bar; the state persists in `localStorage['ky.toolbarCollapsed']`.
  The collapse control is a **sibling** of the collapsible region (see §6.1),
  never inside it, so the toolbar can always be re-expanded.
- Settings is a scroll region (not a modal): monitoring opt-in, language,
  redaction note, footprint, privacy, menu-bar recents, clear history.

### 5.9 Password library and lookup panel (0.5.0)

The owner looks up a password by platform, not by variable name. Everything
below is display only; references stay the canonical identifiers.

- **Rows read like items.** Logo + platform name (15px semibold) + purpose
  (muted) on the first line; a kind chip (`登录密码`, `API Key`, `恢复码`…)
  and the account on the second. `vault.js:credentialParts()` derives them
  from metadata: `platform`, `kind`, `name`, and the free-form `account`
  field (an email or `@handle` becomes the account; the full text is the
  "备注" in the detail). The `secret://…` reference never heads a row; it sits
  in a dashed "引用名" box at the bottom of the detail with a copy button.
- **Library home = platform grid.** Tiles (min 176px, 64px tall, 40px mark,
  `--large-radius`) sorted by item count; "最近使用" rows (from
  `snapshot.recent`) sit above. A tile opens a platform header (52px mark,
  20px name, count, back chevron) and that platform's rows. Search replaces
  both with a flat result list and matches Chinese/English platform names,
  extra aliases (`zfb`, `twitter`), kind labels, account and notes.
- **Copy is one click.** Row hover shows "复制"; the detail's primary button
  copies. Rust copies with the 30 s auto-clear, so the old confirmation
  dialog was dropped (it added a step to the most frequent action without
  adding protection). Reveal still uses the native AppKit sheet.
- **Marks.** `platformMark(id, name)` uses bundled SVG/PNG logos
  (`icons/platforms/`, Simple Icons paths with brand fills, see
  `SOURCES.md`), linear glyphs for generic kinds (server, email, phone,
  person, laptop, key, bank, website), and otherwise a lettered badge whose
  background is `--mark-color` (brand colour table or a stable hue from the
  name). `--mark-size` sets 34/36/40/52px per surface. Monochrome logos
  invert in dark mode.
- **Lookup panel** (`lookup.html`, window label `lookup`, 620×440, no
  decorations, popover vibrancy, always on top): one 20px search field,
  results grouped "最近使用 / 全部密码 / 匹配结果", footer key hints
  (↩ 复制 · ⌘↩ 显示 · esc 关闭). Return copies and closes after 0.9 s with a
  "已复制 … 30 秒后自动清空" status; ⌘Return hides the panel and opens the
  native reveal sheet in the main window. It hides on blur (Spotlight
  behaviour). When the session is covered it shows an unlock button first.
  The selected row is solid accent in light mode and an accent tint in dark
  mode (the bright dark accent is for small marks only).
- **Menu bar.** 查找密码…（⌥⌘K）→ 最近使用的密码 (titles only, up to 5) →
  打开 Ky → 最近复制 ▸ (submenu: redacted history + capture toggle) → 隐藏敏感内容
  / 退出. ⌥⌘K was chosen over ⌘⇧K, which Slack and Xcode already use.
- **Navigation.** The app opens on the library. Sidebar: 密码库, 私密收藏, then
  "其他": 剪贴板历史, 首页.

### 6.0 Restraint rules (v3)

- **One accent.** Mint is used only for the active nav item, the primary
  button and the "redacted" badge. Nothing else is coloured.
- **Two body type sizes.** 13px for running text, 12px for chrome. Larger
  sizes are reserved for real headings (20px) and dialog titles (15px).
  Running text is never given a heading size.
- **Labels sit above their fields.** A field never carries a leading inline
  label.
- **Density over decoration.** List rows are title + meta line + optional
  one-line subtitle. Nothing is boxed that does not need to be.
- **The active nav item is the only tinted one.** The selector is
  `.nav-item[aria-current="page"]`; `aria-current="false"` must NOT match —
  an earlier revision used a bare `[aria-current]` attribute selector, which
  matched every item and lit up the whole sidebar.

### 6.1 Collapsible toolbar — structural rule (regression fix)

**Rule: a control that collapses a region must never live inside that region.**

An earlier revision put `#collapse-toolbar` inside `.toolbar`, and the collapse
rule was `main.collapsed .toolbar { max-height:0; opacity:0; pointer-events:none }`.
That hid the very button needed to restore the toolbar — the app could collapse
but never expand. Fixed by splitting the header:

```html
<header class="toolbar">
  <div class="toolbar-title">…view title + description…</div>   <!-- collapses -->
  <div class="toolbar-right">
    <button id="add">…</button>                                   <!-- stays -->
    <button id="collapse-toolbar">⌃</button>                      <!-- stays -->
  </div>
</header>
```

```css
main.collapsed .toolbar-title { max-height:0; opacity:0; pointer-events:none; }
main.collapsed .toolbar { padding-block: var(--s2); }
```

Only `.toolbar-title` collapses. The chevron, the primary action and the
`aria-expanded` state stay visible, focusable and hit-testable in both states;
the chevron rotates 180° to signal the direction. The collapsed search row
keeps its input usable and drops only the decorative label / kbd / capture
button.

## 7. i18n rules

- **zh-CN is the primary/default language**; `en` is switchable in Settings.
- All strings live in `ui/i18n.js` — **data only**, no DOM access, no side
  effects. `i18n.js` holds 141 keys; zh/en parity is verified (no key is
  zh-only or en-only).
- `ui/lang.js` is the only glue: it applies `data-i18n`,
  `data-i18n-placeholder`, `data-i18n-aria` attributes to the DOM, sets
  `<html lang>`, and talks to the backend.
- Placeholders use `{name}` and are filled by `translate()`.
- **Nothing user-visible is hardcoded** in `render.js` / `app.js`; the only
  literal copy lives in the dictionaries.

### Runtime strings are keys, never finished text

A language switch must re-render *everything*, including text produced at
runtime. The earlier revision wrote already-translated strings into the DOM
(`setStatus(t('status.ready'))`), so switching zh → en left `工作区就绪`,
`抓取已关闭` and the `设置` heading on screen — stale copy.

Rule: every runtime string is stored as an **i18n key** (+ optional vars) and
rendered on demand.

| Surface | Mechanism |
|---|---|
| status line | `core.setStatus(key, vars)` → `messages.status` |
| error banner | `core.setError(key, vars)` → `messages.error` |
| per-form errors | `core.setFormError(id, key, vars)` → `messages.formErrors` |
| confirm dialog | `core.setConfirmText({titleKey, copyKey, labelKey, vars})` |
| view heading / description | `render.renderViewHeading()` |
| primary action label | `render.renderAddLabel()` |
| monitoring indicator | `render.renderMonitorState()` |
| list, empty states, preview | `render.renderList()` / `render.renderPreview()` |

`lang.js` exposes `onLanguageChanged(fn)`; `app.js` subscribes and calls
`render.relocalizeDynamic()`, which re-renders the status line, error lines,
open dialogs, view heading, action label, monitoring indicator and the whole
list/preview. Static markup is re-applied separately by
`lang.applyStaticStrings()` (`data-i18n`, `data-i18n-placeholder`,
`data-i18n-aria`).

### Persistence and precedence

| Layer | Key | Holds |
|---|---|---|
| Backend (source of truth) | `prefs.json` → `lang` | `zh-CN` / `en` |
| localStorage (mirror) | `ky.lang` | the language code only |
| localStorage (mirror) | `ky.toolbarCollapsed` | `0` / `1` |

- On **switch**: `applyLanguage()` → localStorage mirror + `invoke('set_ui_language', {lang})`.
- On **init**: the stored mirror is applied for an instant paint, then
  `syncLanguageFromSnapshot()` pushes it to the backend; if no mirror exists,
  the backend's `snapshot.lang` is adopted and mirrored.
- **Trade-off (explicit):** the local mirror wins on launch, so a language
  changed on a *different* install is overridden by this machine's mirror
  until the user switches language here. If backend-wins is preferred, flip
  the two branches in `lang.js: syncLanguageFromSnapshot`.
- **No secret ever touches storage**: only these two keys are written, and
  both hold non-sensitive UI preferences.

## 8. State & contract

`snapshot()` →
`{ entries:[{id,text,created_at,redacted,snippet,version}], secrets:[{reference,platform,name}], monitoring:bool, locked:bool, lang:string }`

| Command | Returns | Notes |
|---|---|---|
| `snapshot` | snapshot | read; carries `lang` |
| `capture_clipboard` | snapshot | explicit clipboard read |
| `set_monitoring {enabled}` | bool | opt-in toggle |
| `preview_text {text}` | `{text,redacted}` | redaction preview before save |
| `save_text {text,snippet}` | snapshot | snippet = named + versioned |
| `delete_entry {id}` | snapshot | confirm |
| `restore_entry {id}` | snapshot | restore an older version |
| `copy_entry {id}` | void | |
| `copy_reference {reference}` | void | |
| `copy_secret {reference}` | void | one click; Rust copies with 30 s clear, records the reference as recent |
| `show_secret {reference}` | void | native AppKit sheet on the calling window |
| `lookup_index` | `{locked,lang,secrets,recent}` | lookup panel only; metadata, no values |
| `reveal_in_main {reference}` | void | hides the panel, focuses the main window, opens the sheet there |
| `close_lookup` | void | hides the panel |
| `save_secret {reference,value}` | snapshot | overwrite needs explicit confirm |
| `delete_secret {reference}` | snapshot | confirm |
| `lock_app` / `unlock_app` | void / snapshot | privacy lock (not auth) |
| `clear_history` | snapshot | confirm |
| `touch_activity` | void | throttled inactivity reset |
| `set_ui_language {lang}` | snapshot | persists `prefs.lang` |

Events: `history-changed` → refresh (only when visible), `app-locked` → clear
view + privacy screen, `capture-error` → real error message (the backend also
pauses monitoring), `app-unlocked` → the main window drops its cover when the
lookup panel unlocked, `focus-credential` → open that credential before the
reveal sheet, `lookup-open` (panel only) → reload with an optional query.

`snapshot.recent` lists recently copied/revealed references (newest first),
kept in `recent-credentials.json` in the desktop data directory — references
only, never values; deleting a credential removes it.

## 9. Privacy & security decisions (evidence)

1. **Preview-before-save is mandatory.** `preview_text` returns the exact text
   that will be stored; only then may `save_text` run, and it saves the
   *reviewed* text. History never returns a pre-redaction original, and the UI
   never claims one can be recovered.
2. **Secrets never render their value.** The vault shows metadata only.
   `copy_secret` is an explicit click (row, detail, lookup Return or menu bar
   item); Rust performs the copy and schedules the 30 s clear.
3. **Secret input is transient.** The credential value lives only in the
   `input[type=password]` field and is cleared when the dialog closes; it is
   never logged, cached, or re-read.
4. **No polling.** Freshness arrives via `history-changed`. The only
   timer-adjacent call is `touch_activity`, throttled to ≤1 per 15 s from
   key/pointer activity and only while unlocked.
5. **Lock clears transient DOM.** `app-locked` wipes list, preview, search and
   open form fields before the privacy screen appears.
6. **No secret in DOM strings**; all dynamic content uses `textContent`.

## 10. Accessibility decisions (evidence)

- Native `<dialog showModal>` for editor, credential, confirmation and lock.
- Explicit `<label for>` on every input; `aria-describedby` on hints.
- `role="status"` footer; `role="alert"` for errors.
- `:focus-visible` outline in the accent colour; reduced-motion honoured.
- **IME-safe shortcuts**: `isComposing()` checks `e.isComposing` **and**
  `keyCode === 229` before acting on Cmd/Ctrl+F.
- Secret field uses `autocomplete="new-password"` to suppress autofill.
- Collapsed-toolbar button keeps a text `aria-label` in both languages.

## 11. Diagnostics

`window.__kyDiag` keeps the last **10** bridge calls as `{t, cmd, ok, err}`
for native acceptance (`window.__kyLang()` returns the active language).

## 12. Browser support policy

Modern baseline only (native dialog, `:focus-visible`, `color-scheme`,
`prefers-*`, `color-mix`, `backdrop-filter` with an `@supports` fallback,
`hidden`). Tauri 2 ships a current WebView on all targets, so no legacy shims.

## 12.5 Clarity & zero-cognitive-load decisions (2026-11-22)

Product rule: a first-time user must understand every control without docs;
every control exists to help the user reach a goal, not to make them read a
manual. Anything an agent can do must not be asked of the user.

- **Terminology is consistent across surfaces.** Sidebar nav, view headings,
  the lock button and its dialog all use the same words: "Clipboard history /
  My secrets / My snippets"; "Hide screen content" → "Screen content is hidden".
  Previously the button said "Lock workspace" while the dialog said "workspace
  hidden", which read as two different features (user reported confusion).
- **Credential entry is minimal.** Only the two things a human must supply are
  shown by default: platform (select) and the secret value (password field,
  required). Name / account / alias live in a collapsed `<details>` "More
  options" and are optional; a blank name defaults to `main`. The user never
  has to learn what a "reference name" or "alias" is to save a key.
- **Privacy screen is honest about what it is.** It is a privacy shield, not
  authentication — the dialog says so in plain words and tells the user how to
  restore. It never claims to be a device lock.

## 12.6 Clipboard history — usable without losing secrets (2026-11-22)

Product decision: clipboard history must be actually useful; protecting secrets
and a usable history are not a binary trade-off.

- **Never destroy the copied text.** The old `redact()` replaced sensitive lines
  with `[REDACTED]` at capture time, so a user who copied keys saw a full screen
  of `[REDACTED]` and could never recover anything. Now the original text is
  retained in the encrypted `history.enc`; `needs_mask()` only *marks* the entry
  sensitive. The UI shows a masked placeholder by default and reveals the original
  only when the user clicks "Show original" — applies to both the detail pane and
  the clipboard copy (which attaches the 30s auto-clear, same as vault secrets).
- **Source app is recorded.** Each entry stores the frontmost app name at copy
  time (`source: Option<String>`, `#[serde(default)]` for old data) and the UI
  shows "from {app}". macOS uses `NSWorkspace.frontmostApplication`.
- **Menu bar is the quick entry.** The tray already lists recent history and
  copies an entry back on click; sensitive entries show only a redacted summary
  there (never raw secrets in the menu bar).

## 13. Known gaps / non-goals

- No snippet **version diff** — versions are listed and restorable; diff is a
  possible future enhancement (backend owns version normalization).
- `touch_activity` assumes a throttled-inactivity backend contract; if the
  command is missing the call is swallowed with no error.
- The non-Tauri path renders a desktop-only state and disables actions; it
  exists for layout review and test-bridge injection, never as a product mode.

## 14. Validation evidence

- `node --check` clean on `app.js`, `core.js`, `render.js`, `i18n.js`,
  `lang.js`.
- i18n audit: 141 keys, zh/en parity, every `t(...)` / `data-i18n` reference
  resolves to a dictionary key; no hardcoded user-visible copy left in
  `render.js` / `app.js`.
- Browser acceptance (headless Chrome, mock `__TAURI__` bridge) — run from a
  scratch directory, no test artifacts left in the repo:
  - toolbar starts expanded; default language is zh-CN (`历史`);
  - after collapse: `#collapse-toolbar` still visible, `pointer-events:auto`,
    `aria-expanded=false`, title region height 0;
  - **restore works**: clicking the same control again removes the collapsed
    class, title height returns to 53px, `aria-expanded=true`, title intact;
  - **language switch zh → en**: `<html lang>`=en, heading `History`, description
    `A little less copying…`, status `Workspace ready`, monitor `Capture is off`,
    action `＋ Add text`, nav `History`, list label `TEXT`, capture
    `Capture clipboard`, language select aria-label `Interface language`,
    `localStorage['ky.lang']='en'`, `set_ui_language` invoked and OK; a regex
    check confirms **no Chinese characters remain** in any dynamic text;
  - settings view heading follows the language (`设置` ↔ `Settings`);
  - **en → zh** restores every string and the mirror (`zh-CN`);
  - zero uncaught page errors.
- The macOS app was launched locally with an isolated test store by the parent.
  Menu-bar interaction, vibrancy rendering and actual memory totals remain to be
  verified on the final build.

## Shared desktop controls

Use `platformMark(id)` for credentials, platform choices, repository providers and social destinations. Marks resolve to bundled assets; custom names use initials. Keep an adjacent text label. The platform label does not imply a publishing integration.

Use the shared field and picker for static and dynamic forms. Editable platform suggestions keep custom input and IME composition. Use inline errors for field correction, a persistent state for repository conflicts, and transient feedback after explicit actions. Announce each result once, preserve keyboard focus and clear notifications when the workspace locks.

The sharing preview works from a selected snapshot. Copying or saving a card renders only its title, chosen paragraphs and chosen image into PNG. Offline HTML carries the version identifier for feedback.
