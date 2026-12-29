# Fingertip Agent

Fingertip Agent brings Codex and T3 Code to Stream Deck. Follow live task status,
open the matching thread, and apply a model and thinking level with one key press.
Choose the app per key. All T3 keys share one connection.

[![Fingertip Agent for Stream Deck](marketplace-assets/thumbnail.png)](https://marketplace.elgato.com/product/fingertip-agent-eb6fc4f2-5c44-4d98-a825-4e7bb97d1ccd)

**New in [1.3.0](#version-130)** — Filter projects in your local T3 Code
sidebar and the task keys follow. To match the project colors you use in T3,
enable **Appearance → Color by project** and set **Project Color Opacity**
to **100%**.

## Features

- Codex / ChatGPT and T3 Code on the same Stream Deck, with an app selection
  for Task, Model and Fast Mode keys. T3 uses one shared connection across profiles.
- Live keys for Idle, Working, Done, Waiting, and Approval Required states.
- Animated working and transition feedback, with configurable shared state
  colors, typography, alignment, and borders.
- Project bars use T3 icon colors or a consistent shade based on the project
  name. Adjust the opacity to blend with the status color. The label uses
  whichever gives better contrast on the resulting bar, black or white.
- Project bars scale with the project-name font and keep the title vertically
  centered with balanced padding.
- Separate `Pinned + Projects` and `Tasks` sources that follow ChatGPT's
  sidebar order, including custom sections and the unified project/chat order.
- One-key navigation to the exact matching Codex task, with a choice of the
  last-active, leftmost, or rightmost ChatGPT window. Active tasks can open a
  fresh ChatGPT conversation when needed.
- Configurable Agent Model keys apply a chosen model and thinking level to the
  active thread. Models and their supported thinking levels are discovered from
  the installed app, including newly available models without a plugin update.
  Each key has its own background color, font sizes, and text alignment.
- A standalone Fast Mode key toggles the active thread's service tier where
  supported by the selected app and provider.
- Single press opens a task, double press highlights it, and long press marks
  it unread.
- Optional task-owned line-change statistics and queue badges for Codex,
  plus ongoing-goal badges with configurable placement and size.
- Shared settings organized into General, Appearance, Notifications, and
  Status tabs.
- Independent notifications when a task enters Done or Approval Required:
  `Off`, `Toast`, `Audio`, or `Both`. Done notifications are suppressed while
  the task has an active Goal, including when the Goal badge is hidden.
- macOS system-sound presets or a custom audio file for each transition, with
  a test-play button, independent volume controls, repeat counts, and repeat
  delays.

![General settings](marketplace-assets/gallery-4-settings-general.png)

![Shared appearance settings](marketplace-assets/gallery-5-settings-appearance.png)

![Done and blocked notification settings](marketplace-assets/gallery-6-settings-notifications.png)

![Configurable model keys for Codex and T3 Code](marketplace-assets/gallery-7-model-keys.png)

Native Toast notifications follow the notification style configured in macOS:
Temporary notifications disappear automatically, while Persistent
notifications remain until dismissed. Audio files are copied locally; accepted
formats are AAC, AIFF, AU, CAF, M4A, MP3, MP4, and WAV up to 25 MB.

## Requirements

- macOS 13 or newer
- Stream Deck 7.1 or newer
- ChatGPT / Codex for macOS or a local T3 Code instance with orchestration protocol 2
- Node.js 24 for development or manual installation

## Install

[Get Fingertip Agent from the Elgato Marketplace](https://marketplace.elgato.com/product/fingertip-agent-eb6fc4f2-5c44-4d98-a825-4e7bb97d1ccd),
or give your coding agent this prompt from the repository directory:

> Install Fingertip Agent on this Mac. First verify the requirements above. Then run
> `npm ci`, `npm run check`, and `npm run build`. Validate
> `com.lukas-bhm.fingertip.sdPlugin` with the Stream Deck CLI, link that plugin
> directory into Stream Deck, and restart the plugin. Do not modify the source.
> Tell me about any failed check or macOS permission prompt.

## Settings

Add or select an **Agent Task** key in Stream Deck and choose its app:

- **General** selects the sidebar source, one-based task position, badges, and
  target ChatGPT window. Codex lets you move active and unread threads to the
  top. T3 always does this. Pinned threads keep their order in both apps.
- **Appearance** controls shared key colors, fonts, alignment, borders,
  project bar colors, project-color opacity, and line-change statistics.
- **Notif.** configures Done and Approval Required notifications independently.
  Audio and Both modes expose the sound source, system preset or custom-file
  picker, test-play control, volume, repeat count, and repeat delay.
- **Status** shows the current key preview, connection diagnostics, component
  versions, and a manual reconnect action.

Appearance and notification preferences are global and apply to every Agent
Task key. Source and task position remain specific to each key.

Add an **Agent Model** key and choose a model and thinking level from the
**General** dropdowns. The list comes from the selected app and
refreshes automatically; **Status → Refresh models** also reloads it on demand.
Changing models selects that model's advertised default thinking level.
Saved selections remain intact when the app is offline or a model becomes
unavailable. Unsupported combinations show a warning and are not applied.

**Appearance** previews the inactive and active states side by side. Choose
the background, **Active Tint**, and **Tint Opacity** for each key. The default
is a 25% blue tint. Set opacity to 0% for an outline alone or 100% for a
solid active background. Only a confirmed match with the active thread's
model and thinking level highlights the key.

Versioned names like `gpt-6.3-astra` appear as **6.3** above **Astra**, with
the thinking level below. Other model names use one or two lines. Text is
centered by default. You can adjust the alignment and the model and thinking
sizes independently of the shared Agent Task appearance settings.

Open the chat you want to change and press the key to set its model and
thinking level for the next turn. Once the app confirms the change, the
pressed key's border briefly glows blue. No prompt is sent. Add **Fast Mode** as
a separate key to switch between standard and fast speed.

On newer ChatGPT versions, keep the model picker visible in the main window.
Allow Stream Deck under **System Settings → Privacy & Security → Accessibility**.
The model key's **Status** tab shows whether Fingertip can reach the picker.
The picker opens briefly on a press. Leave the menu closed between presses.

Use Agent Model keys for new layouts. Existing XL Model Option keys select
the first available model in their saved family in ChatGPT's catalog and
keep their saved thinking level. The old Back key remains available on
these profiles. Fingertip does not install a new selector profile.

## T3 Code

### Pair once

1. On a Task or Model key, select **General → App → T3 Code**.
2. In T3 Code, open **Settings → Sharing & access** (**Connections** in older
   versions). Copy a fresh link or code into **T3 pairing link or code**.
3. If you copied a code or a link without a server address, such as
   `t3code://app/pair#token=…`, copy the address under **Sharing & access →
   Version** into **T3 server address**.
4. Click **Connect all T3 keys**.

All T3 keys share this connection across profiles and plugin restarts.
To switch servers, choose **Change shared connection**. Additional keys only
need **App → T3 Code**. Fast Mode has its own app selector.

Fingertip uses T3 orchestration protocol 2 over authenticated HTTP and WebSocket.
Pairing requests `orchestration:read` and `orchestration:operate` for task
status, model changes and marking threads unread. The session and its private
proof key are stored in `~/.config/fingertip/t3-session.json` with owner-only
file permissions. On hosts that support renewal, new pairings renew automatically
during use and can reconnect within the server’s renewal window. When T3 rejects
a session, Fingertip shows the pairing form. Local HTTP and remote HTTPS origins
are supported.

### Choose the projects on your keys

1. In the paired T3 desktop app on this Mac, select one or more projects in
   the sidebar. Fingertip applies the filter before assigning key positions.
2. Set **Source** to **Pinned + Active Threads** or **Unpinned Active Threads**.
   Set **Task Position** to **1** for the first matching thread, **2** for the
   next, and so on.
3. Change the sidebar selection to switch projects across your T3 task keys
   within a few seconds. Clear the filter to show all projects again.

![Codex and T3 Code task keys with project labels](marketplace-assets/gallery-2-task-context.png)

Pinned threads keep their order. Unread returns and requests for input appear
ahead of the Working shelf, followed by read, idle threads. The inbox uses the
most recent return first and Working uses send order. Other sidebar grouping
layouts do not change this order. Archived, settled and snoozed threads,
subagents and side chats never take up a key.

Background waits stay **Working**. Press to open a thread, double press to
highlight it, or hold to mark it unread. Marking a completion unread restores
the Done color without repeating the notification.

### Match project colors

Enable **Appearance → Color by project** and set **Project Color Opacity** to
**100%** to match the swatches in T3's project icon picker. Fingertip follows color
changes for custom icons and monograms and uses T3's palette for automatic
monograms. Emoji, image icons and unrecognized colors use Fingertip's
name-based color.

Status colors, animations, project labels, Goal badges and notifications use
the shared settings. Queue and Git-diff badges are available for Codex only.

### Model and Fast Mode keys

Model and Fast Mode keys follow the thread in the selected T3 Code window.
Allow Stream Deck under **System Settings → Privacy & Security → Accessibility**.
Fingertip reads the environment and thread IDs from the window's top-level
route and checks them again on each press. Drafts, settings, pop-outs without
a thread route and threads from another server have no target. The **Status**
tab on an Agent Model key explains which target is available.

When the desktop app isn't running, the keys use the paired server's latest
open time (`opens.openedAt`). Only older servers without open records use
`lastVisitedAt`. An ambiguous timestamp leaves the keys without a target.
Models and reasoning choices come from T3's provider
catalog. Fast Mode is enabled only when the selected model advertises a
supported Fast Mode or priority service-tier option. Writes require both a
successful command and matching server readback before reporting success.

On disconnect, existing task images become stale/offline and mutations are
disabled. Reconnection replaces the thread list from a fresh snapshot without
replaying completion notifications. No agent is launched to read task status.

## Development

```sh
npm ci
npm run check
npm run build
npx streamdeck validate com.lukas-bhm.fingertip.sdPlugin
npx streamdeck pack com.lukas-bhm.fingertip.sdPlugin --output dist
```

Use `npm run reload` to build and restart the linked plugin during local
development.

Bundle discovery supports both the original Codex executable and the signed
CLI nested inside current ChatGPT releases. Catalog initialization allows up
to 30 seconds, while regular requests keep their 5-second deadline. Reconnects
wait for the previous catalog process to stop before starting another one.
Optional history requests that exceed the 16 MiB response limit omit change
statistics for that task while keeping the catalog connection available.

Model discovery shares the existing catalog connection. Requests are queued
and serialized so model refreshes cannot interrupt task or history queries.
The desktop adapter supports current settings, read-state, and queue protocols,
with legacy settings fallback for older app versions.
Desktop IPC read-state v3 requires the app's account and execution-host context.
Until this connection observes a local read-state event, marking a task unread
is unavailable; the plugin does not guess that context. Model changes are
independent of this restriction.

On ChatGPT builds without a desktop socket, including 26.1218.51550, Task
keys poll the local app server about every two seconds while ChatGPT runs.
Fingertip combines the read receipts in `thread/list` with the latest turn
status from the read-only `thread_history_1.sqlite` index. This status check
reads no message content. Holding a key marks the task unread using the
observed receipt revision. A conflict requires another key press.

Polling distinguishes Working, Done and Idle. Approval and input prompts
can appear as Working when the server omits the corresponding flags.
Reconnect refreshes both connections for ChatGPT keys.

Model and Fast Mode keys use desktop IPC when connected. Otherwise, a
bundled macOS helper checks the main ChatGPT window's model picker every
two seconds while these keys are visible. It reads the model and effort
labels and estimates the speed indicator from the space reserved for the
lightning icon. An uncertain reading shows a gray bolt. A press checks
the actual menu selection, including the Speed submenu on models with
Ultrafast. Success requires matching feedback from the picker. The helper
uses Accessibility actions and sends arrows and Escape only to the focused
Power control. It never reads or types message text. This fallback depends
on the current ChatGPT picker layout and English or German control labels.

Read-state recovery also observes `electron-thread-read-state-v1` through the
existing global-state watcher and catalog refresh. In ChatGPT/Codex
26.1016.51333, a read/unread change can persist without a desktop IPC broadcast,
and a fresh owner snapshot can contain the new flag at the same stream revision.
Fingertip therefore uses per-thread, account/host-sensitive change tokens only to
request a fresh snapshot for affected subscriptions, and accepts updated read
state at an unchanged revision. Persisted lists are never used directly as the
active account's read state. A thread read immediately while open can leave the
persisted list unchanged and clear its owner state without broadcasting patches.
The regular catalog refresh therefore also checks each new Done owner/revision
once. A same-revision snapshot settles the key back to Idle if already read;
genuinely unread threads stay Done without repeatedly fetching their snapshots.

## Version 1.3.0

- T3 task keys follow the project filter in the paired local desktop sidebar.
  Active and unread threads take priority over read, idle threads. Pins stay
  in order and side chats no longer occupy keys.
- Project bars can match T3 icon colors. Labels use black or white text for
  the best contrast at the selected opacity.
- T3 background waits stay Working. Marking a completed thread unread no
  longer triggers a second Done alert.
- New T3 pairings renew automatically on supported servers. If T3 revokes
  access, use the pairing form to reconnect all keys.
- Large T3 histories take less work to refresh. Keys share one task list
  and skip subagents early.
- Audio alerts fall back to the macOS player if the bundled helper is
  missing or lacks permission to start.

## Version 1.2.0

- Added T3 Code support for Task, Model and Fast Mode keys alongside Codex.
- Pair T3 once for all keys and profiles; existing Codex keys retain their settings.
- Show live T3 status and open the matching thread. Model and Fast Mode keys target the most recently visited thread (single window).
- Match T3's inbox and Working shelf order: newly completed tasks move ahead of running tasks, while pinned threads keep their order.
- Fixed direct typing in Task Position and preserved live task state during T3 repository-enrichment updates.
- Refreshed Marketplace artwork and setup instructions for both apps.

## Version 1.1.3

- Fixed task keys staying green after a thread has already been read in Codex, including replies read immediately while the thread is open.
- Recover missed read-state updates through targeted status refreshes, while keeping genuinely unread threads green.
- Preserve read-state events received before a thread finishes loading.

## Version 1.1.2

- Replaced the bundled Model Selector with configurable Codex Model keys. Models and supported thinking levels are discovered dynamically from the installed app.
- Added per-key background color, model and thinking font sizes, and text alignment. A live border highlights keys matching the active thread.
- Made Fast Mode available as a standalone action.
- Updated desktop integration for current model settings, read-state, and task queue protocols. Model changes are confirmed through the live settings stream.
- Restored live task lists and status updates with current ChatGPT for macOS releases, with more reliable startup and reconnection.
- Updated task ordering for custom sidebar sections and the unified project/chat order.
- Improved handling of oversized task histories and optional goal lookup errors. Change statistics are skipped for histories that exceed the response limit.
- Suppressed Done notifications while an active Goal continues, even when its badge is hidden, and prevented delayed alerts for outdated task states.
- Fixed outdated connection diagnostics in settings.

Upgrade note: Replace existing Model Selector launcher and profile keys with Codex Model keys. Model keys apply to the active existing thread; open a thread before using them. Empty new composers are no longer supported for model selection.

## Version 1.1.1

- Added Astra 6 above Sol with five monochrome stellar key images.
- Versioned selector layouts by content so existing Model Selector keys open
  the current layout after a plugin update, independently on each Stream Deck.
- Kept existing launcher action IDs and settings compatible with previous releases.
- Documented Elgato's profile-installation confirmation when opening an updated layout.

## Version 1.1.0

- Added a bundled Stream Deck XL Model Selector with Sol, Terra, and Luna
  across Light, Medium, High, Extra High, and Max thinking levels.
- Highlighted the active model combination and applied selections directly to
  the visible ChatGPT task or to a new Composer before its first prompt.
- Added a live Fast Mode key that follows the targeted task and toggles its
  service tier without leaving the selector profile.

## Version 1.0.5

- Restored reliable live status tracking after ChatGPT IPC disconnects with
  fast, bounded automatic reconnects.
- Made active and unread Thread ordering consistent across every Task key,
  including migration of the previous per-key preference.

## Version 1.0.4

- Compatibility with new ChatGPT version (`.codex-global-state.json` size
  increase).

## Version 1.0.3

- Added deterministic project-colored title bars with configurable opacity,
  dynamic status-color mixing, and contrast-aware text.
- Made project-bar height follow the project-name font size and vertically
  centered the title with balanced padding.
- Added single-, double-, and long-press task gestures for opening,
  highlighting, and marking tasks unread.
- Added repeat count and delay controls for Done and Approval Required audio
  notifications.
- Updated the release metadata and documentation for 1.0.3.

## Version 1.0.2

- Added tabbed settings for a roomier Property Inspector.
- Added independent Done and Approval Required notifications.
- Added Toast, Audio, and combined Both notification modes.
- Added macOS system sounds, custom audio import, test playback, and volume.
- Added shared appearance controls, task change statistics, and queue/goal
  badges.

## Version 1.0.1

- Published the first Fingertip Agent release for Stream Deck.
- Added live Codex task status, sidebar-based task selection, direct task
  navigation, and configurable key appearance.

## Compatibility and privacy

Appearance settings and imported sounds stay on the Mac. Fingertip exchanges
task data and commands with the selected app or paired T3 server. To follow
the local project filter, it reads the matching T3 desktop profile's sidebar
selection and grouping preferences in read-only mode.
Fingertip Agent uses ChatGPT's private, unsupported desktop IPC protocol. A future
ChatGPT update may require a compatibility update.

## License

[MIT](LICENSE)
