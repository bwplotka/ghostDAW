# ghostDAW fork design

Living specification for all features, patches, and deviations in `bwplotka/ghostDAW` relative to upstream [`andremichelle/openDAW`](https://github.com/andremichelle/openDAW).

Update this document in every commit that introduces, changes, or upstreams a fork deviation. See [FORK_AGENTS.md](FORK_AGENTS.md) for development and sync rules.

## Summary of deviations

| Area | Implementation status | Upstream status | Reason not upstreamed | Upstream hook points |
|------|-----------------------|-----------------|-----------------------|----------------------|
| Fork agent rules and design docs | `implemented` | `not-planned-upstream` | Fork-specific governance and sync tracking | `AGENTS.md`, `CLAUDE.md` |
| Fork README | `implemented` | `not-planned-upstream` | Describes `ghostDAW` plan and links to upstream `openDAW` README | `README.md` |
| Ghost suggestion layer for MIDI regions and clips | `implemented` | `not-planned-upstream` | Upstream policy explicitly rejects AI-proposed musical compositions | `StudioService.ts`, `StudioMenu.ts`, `Footer.tsx`, `RegionLane.tsx`, `RegionRenderer.ts`, `RegionContextMenu.ts`, `ClipLane.tsx`, `ClipPlaceholder.tsx`, `Clip.tsx`, `Clip.sass`, `ClipContextMenu.ts`, `StudioScriptHost.ts`, `AgentConnection.ts`, `AgentTexts.ts` |
<<<<<<< HEAD
| MCP ghost proposal tools and Chrome extension relay support | `implemented` | `not-planned-upstream` | Direct musical proposal tools (`propose_notes`, `list_ghosts`, `resolve_ghost`), universal MCP JSON copy, and dev HTTP/extension CORS | `AgentConnection.ts`, `AgentTexts.ts`, `AgentConnectDialog.tsx`, `packages/server/agent-relay/server.js`, `packages/server/agent-relay/relay.js`, `packages/server/agent-relay/test/relay.test.js`, `package.json` |
| Inline ghost action bar and keyboard shortcuts | `implemented` | `not-planned-upstream` | Floating Accept/A-B/Reject bar on selected ghost regions plus Enter/Esc/Alt+B shortcuts | `RegionsArea.tsx`, `RegionsShortcuts.ts` |
=======
| Inline ghost action bar and keyboard shortcuts | `implemented` | `not-planned-upstream` | Part of the fork-only ghost suggestion UX not aligned with upstream's non-compositional AI policy | `AudioUnitsTimeline.tsx`, `RegionsArea.tsx`, `RegionsShortcuts.ts` |
>>>>>>> 48ffdd399 (ghost: document inline ghost overlay and shortcuts in FORK_DESIGN.md)

## Upstream PR tracker

Track fixes and improvements opened as Draft PRs against `andremichelle/openDAW` before or while carried in `ghostDAW`. Remove rows once merged upstream and synced into `ghostDAW` `main`.

| Upstream PR | Local commit in `ghostDAW` | Summary | Status |
|-------------|----------------------------|---------|--------|
| None yet | - | - | - |

---

## Implemented deviations

### 1. Fork agent rules and design docs

- **Implementation status:** `implemented`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Defines `ghostDAW` fork workflow, upstream-first policy, and living specification for fork-only capabilities.
- **Files added:** `FORK_AGENTS.md`, `FORK_DESIGN.md`
- **Upstream hook points:** One-line pointer at the top of `AGENTS.md` and `@FORK_AGENTS.md` include in `CLAUDE.md`.

### 2. Fork README

- **Implementation status:** `implemented`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Presents the `ghostDAW` roadmap, quickstart, and fork docs while linking directly to the upstream `openDAW` README for main DAW documentation.
- **Upstream hook points:** Replaces root `README.md` (keep local on upstream syncs via `git checkout --ours README.md` if upstream edits it).

### 3. Ghost suggestion layer for MIDI regions and clips

- **Implementation status:** `implemented`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Upstream openDAW explicitly avoids AI-proposed musical ideas (`README.md` links to `opendaw.studio/manuals/ai`, and `packages/app/studio/src/script/AgentTexts.ts` instructs connected agents not to propose musical additions). `ghostDAW` exists specifically to give beginners and producers an interactive, click-to-accept suggestion layer while keeping human control over every note.

#### Implemented behavior

- **Core model:** Proposed MIDI boxes are real `NoteRegionBox` or `NoteClipBox` entries tracked in `GhostRegistry` keyed by box UUID (`UUID.newSet`). No changes to `packages/studio/forge-boxes` schemas are needed, so audio playback works through the unmodified Rust WASM engine and `.dawproject` exports stay valid.
- **Overlap handling:** `GhostActions.proposeDemoChords` checks `RegionOverlap.hasSpace` on the target `TrackBox`. Empty bar ranges receive the ghost region directly; occupied bar ranges mute the existing region and place the ghost region on a parallel temporary `TrackBox` lane under the same `AudioUnitBox` so `validateTracks` never sees overlapping regions.
- **Visual rendering:** `GhostRenderer.paintOverlay` renders dashed cyan borders, translucent tint, and a `GHOST` pill badge over ghost timeline regions. Ghost clips in the Clip Launcher carry a `.ghost` CSS class with matching dashed outline and tint.
- **User actions:** Available from the `Ghost Suggestions` studio menu, region/clip context menus, and the `Ghosts` footer counter (click to accept all, Shift+Click to reject all):
  - **Audition (A/B):** Loops the ghost region and toggles mute between the ghost box and the replaced region.
  - **Accept:** Removes the box from `GhostRegistry` and, when on a parallel rewrite lane, moves it onto the primary track with overlap resolution and deletes the empty temporary lane in one `editing.modify` transaction.
  - **Reject:** Deletes the ghost box, deletes any empty temporary lane, and restores `mute = false` on the replaced region in one `editing.modify` transaction.
- **Agent integration:** When `Auto-Ghost Agent Edits` is enabled (default on), `StudioScriptHost.applyUpdates` registers newly created `NoteRegionBox` and `NoteClipBox` UUIDs from `UpdateTask` diffs into `GhostRegistry`, and `AgentConnection` exposes pending `ghosts` in `get_context()`.

#### Isolated files and upstream hook points

- **Isolated directory:** `packages/app/studio/src/ghost/` (`GhostRegistry.ts`, `GhostActions.ts`, `GhostRenderer.ts`, `GhostFooterItem.tsx`, `GhostRegionOverlay.tsx`, `GhostRegionOverlay.sass`, `GhostSelectionActions.ts`, `GhostService.ts`, `GhostLayer.test.ts`, `GhostInlineControls.test.ts`).
- **Upstream hook points:**
  - `packages/app/studio/src/service/StudioService.ts` (owns and binds `GhostService`)
  - `packages/app/studio/src/service/StudioMenu.ts` (`Ghost Suggestions` submenu)
  - `packages/app/studio/src/ui/Footer.tsx` (`Ghosts` pending count indicator with click/Shift+Click accept/reject)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/regions/RegionLane.tsx` (repaint on ghost registry changes)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/regions/RegionRenderer.ts` (`GhostRenderer.paintOverlay` pass)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/regions/RegionContextMenu.ts` (Accept, Reject, Audition items)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/clips/ClipLane.tsx`, `ClipPlaceholder.tsx`, `Clip.tsx`, `Clip.sass`, `ClipContextMenu.ts` (`.ghost` class and context menu actions)
  - `packages/app/studio/src/script/StudioScriptHost.ts`, `AgentConnection.ts`, `AgentTexts.ts` (auto-ghost new agent note boxes and expose `ghosts` in context)

### 4. MCP ghost proposal tools and Chrome extension relay support

- **Implementation status:** `implemented`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Enables any external MCP client or Chrome sidebar extension (Antigravity, Claude, Cursor, Codex, or custom browser sidebars) to propose editable ghost MIDI regions directly without upstream's non-compositional agent restriction.
- **Implemented behavior:**
  - `GhostActions.proposeNotes` generalizes demo chord proposals to arbitrary note lists with optional target `TrackBox` UUID and automatic parallel-lane overlap handling.
  - `GhostAgentTools` adds three direct MCP tools (`propose_notes`, `list_ghosts`, `resolve_ghost`) and updates `AgentTexts.Instructions` for ghost-box co-piloting.
  - `AgentConnectDialog` adds a `Copy MCP JSON` button outputting a standard `mcpServers.ghostdaw` HTTP config usable across MCP clients and Chrome sidebar extensions.
  - `agent-relay` allows `http://localhost:8080-8089` in dev mode (for SSH tunneling without `mkcert`) and answers CORS preflight (`OPTIONS`) for `chrome-extension://` and configured studio origins on `/agent/mcp`.
  - Root `package.json` adds `dev:agent-relay` and `dev:ghost` scripts.
- **Isolated files:** `packages/app/studio/src/ghost/GhostActions.ts`, `packages/app/studio/src/ghost/GhostAgentTools.ts`, `packages/app/studio/src/ghost/GhostAgentTools.test.ts`.
- **Upstream hook points:** `AgentConnection.ts`, `AgentTexts.ts`, `AgentConnectDialog.tsx`, `packages/server/agent-relay/server.js`, `packages/server/agent-relay/relay.js`, `packages/server/agent-relay/test/relay.test.js`, `package.json`.

### 5. Inline ghost action bar and keyboard shortcuts

- **Implementation status:** `implemented`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Directly supports the fork-only Ghost Suggestion Layer UX so users can audition, accept, or reject proposed MIDI boxes without right-clicking into context menus.
- **Implemented behavior:**
  - `GhostRegionOverlay` mounts as a sibling of `RegionsArea` in `AudioUnitsTimeline` on the same grid cell (`z-index: 9999`, below surface flyouts) so button clicks do not bubble into `RegionsArea` capture handlers or context menus.
  - Picks the first selected ghost region whose track is visible in both vertical viewport bounds and horizontal `TimelineRange` (`unitOverlaps`), clamps its anchor (`Readonly<Point>`) inside the overlay viewport, subscribes to selected ghost changes and track style resizes, uses dynamic `ShortcutTooltip` providers, and force-hides `TextTooltip` when hidden.
  - Registers rebindable shortcuts in `RegionsShortcuts` (`Y` accept, `N` reject, `B` A/B audition) with `{preventDefault: false}` so non-ghost selections fall through cleanly and `Escape` or macOS Option dead keys are avoided.
- **Isolated files:** `packages/app/studio/src/ghost/GhostRegionOverlay.tsx`, `GhostRegionOverlay.sass`, `GhostSelectionActions.ts`, `GhostInlineControls.test.ts`.
- **Upstream hook points:** `AudioUnitsTimeline.tsx`, `RegionsArea.tsx`, `RegionsShortcuts.ts`.

---

## Planned fork-only features

- Multi-variation ghost proposals (cycle 2-3 alternatives in one slot while looping)
- Dedicated Chrome sidebar extension talking to ghostDAW's `/agent/mcp` relay (or WebMCP) so any browser sidebar agent can propose ghost boxes
