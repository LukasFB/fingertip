# Marketplace submission 1.3.0

## Title

Fingertip Agent

## Short description

Track Codex and T3 Code tasks on Stream Deck for macOS. Open a thread,
switch models or see which task needs your approval.

## Description

Fingertip Agent shows live Codex and T3 Code tasks on Stream Deck for macOS.
See which tasks are running, finished or waiting for approval. Press a key to
open the matching thread, double press to highlight it or hold to mark it unread.

Choose Codex or T3 Code for each key. Pair T3 once for all keys and profiles.
Select projects in your local T3 sidebar to change which threads appear on
Stream Deck. Pins keep their order. Active and unread threads come next,
followed by idle threads.

Match project labels to T3 icon colors or blend them with task status colors.
Adjust fonts, alignment and borders across your task keys. Set separate alerts
for completed tasks and approval requests using macOS notifications, system
sounds or your own audio files.

Save a model and thinking level to a key. Press it to apply both to an open
thread. The matching key lights up when the app confirms the change. Add a
Fast Mode key if your provider supports it.

Codex also offers line-change counts, queue badges and window selection.
T3 model and Fast Mode keys use the most recently visited thread and assume
one window.

Requires macOS 13 or later, Stream Deck 7.1 or later and either Codex / ChatGPT
for macOS or a local T3 Code instance with orchestration protocol 2.

## Release notes

T3 keys follow your local project filter and icon colors. Active and unread
threads come first after pins. Marking a thread unread no longer repeats
alerts. New T3 sessions renew on supported servers.

## AI usage

AI assisted with code, tests, listing text and the layout of the release
images. The task keys and settings shown in the images come from the plugin
itself using example data.

## Upload files

Use `dist/1.3.0/com.lukas-bhm.fingertip.streamDeckPlugin` (manifest 1.3.0.0)
as the product file. The Marketplace app icon is `icons/app-icon-288.png`.
The following 1920 × 960 PNGs are in `marketplace-assets/` inside the bundle.

1. `thumbnail.png` — Codex and T3 Code on Stream Deck.
2. `gallery-1-live-status.png` — Working, Done and Approval states.
3. `gallery-2-task-context.png` — T3 project filters and Codex badges.
4. `gallery-3-exact-task.png` — Open, highlight and mark unread.
5. `gallery-4-settings-general.png` — Shared T3 pairing and task selection.
6. `gallery-5-settings-appearance.png` — T3 icon colors and project labels.
7. `gallery-6-settings-notifications.png` — Notification and audio controls.
8. `gallery-7-model-keys.png` — Configurable model keys and Fast Mode.

Use the [setup guide](https://github.com/LukasFB/fingertip#t3-code) for
pairing instructions. The contact sheet is for review only.
