# ghostDAW fork design

Living specification for all features, patches, and deviations in `bwplotka/ghostDAW` relative to upstream [`andremichelle/openDAW`](https://github.com/andremichelle/openDAW).

Update this document in every commit that introduces, changes, or upstreams a fork deviation. See [FORK_AGENTS.md](FORK_AGENTS.md) for development and sync rules.

## Summary of deviations

| Area | Implementation status | Upstream status | Reason not upstreamed | Upstream hook points |
|------|-----------------------|-----------------|-----------------------|----------------------|
| Fork agent rules and design docs | `implemented` | `not-planned-upstream` | Fork-specific governance and sync tracking | `AGENTS.md`, `CLAUDE.md` |
| Fork README | `implemented` | `not-planned-upstream` | Describes `ghostDAW` plan and links to upstream `openDAW` README | `README.md` |
| Ghost suggestion layer for MIDI regions and clips | `planned` | `not-planned-upstream` | Upstream policy explicitly rejects AI-proposed musical compositions | `RegionRenderer.ts`, `RegionContextMenu.ts`, `Clip.tsx`, `StudioScriptHost.ts`, `AgentConnection.ts` |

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

---

## Planned fork-only features

### 1. Ghost suggestion layer for MIDI regions and clips

- **Implementation status:** `planned`
- **Upstream status:** `not-planned-upstream`
- **Why not upstream:** Upstream openDAW explicitly avoids AI-proposed musical ideas (`README.md` links to `opendaw.studio/manuals/ai`, and `packages/app/studio/src/script/AgentTexts.ts` instructs connected agents not to propose musical additions). `ghostDAW` exists specifically to give beginners and producers an interactive, click-to-accept suggestion layer while keeping human control over every note.

#### Spec

- **Core model:** Proposed MIDI boxes are stored as real `NoteRegionBox` or `NoteClipBox` entries in the `BoxGraph` and tracked in a sidecar `GhostRegistry` keyed by box UUID (`UUID.newSet` / `UUID.newMap`). No changes to `packages/studio/forge-boxes` schemas are required, so audio playback works through the unmodified Rust WASM engine and `.dawproject` exports stay valid.
- **Overlap handling:** openDAW enforces non-overlapping regions per `TrackBox` (`ProjectApi.createTrackRegion` resolves overlaps and `validateTracks` asserts on them). Proposals into empty timeline space land directly on the target `TrackBox`; proposed rewrites of an occupied bar range land on a parallel ghost `TrackBox` lane under the same `AudioUnitBox` so the user can A/B compare without overwriting existing notes.
- **Visual rendering:** Ghost regions render with a dashed outline, translucent fill, and subtle label badge. Ghost clips in the Clip Launcher carry a `.ghost` CSS class with matching visual treatment.
- **User actions:** Every ghost box supports three actions via context menu, floating controls, and keyboard shortcuts:
  - **Audition:** Loop and A/B toggle mute between the ghost box and the original region it would replace.
  - **Accept:** Remove the box from `GhostRegistry` (and if on a parallel rewrite lane, move it onto the primary track with overlap resolution and remove the temporary lane) in one `editing.modify` undo transaction.
  - **Reject:** Delete the ghost box and any temporary ghost lane cleanly.
- **Agent integration:** Intercept `UpdateTask` diffs returning from `StudioScriptHost` and `AgentConnection` (plus optional explicit proposal tools) so AI-created regions and clips enter `GhostRegistry` automatically instead of silently mutating the song.

#### Planned file layout and upstream hook points

- **New isolated directory:** `packages/app/studio/src/ghost/` (`GhostRegistry.ts`, `GhostActions.ts`, `GhostRenderer.ts`, `GhostAgentBridge.ts`).
- **Expected upstream hook points:**
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/regions/RegionRenderer.ts` (ghost visual pass)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/regions/RegionContextMenu.ts` (Accept, Reject, Audition items)
  - `packages/app/studio/src/ui/timeline/tracks/audio-unit/clips/Clip.tsx` and `Clip.sass` (`.ghost` class styling)
  - `packages/app/studio/src/script/StudioScriptHost.ts` and `AgentConnection.ts` (route AI diffs into `GhostRegistry`)
