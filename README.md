# ghostDAW

**ghostDAW** is a fork of [openDAW](https://github.com/andremichelle/openDAW) focused on adding an interactive **Ghost Suggestion Layer** for music creation. Instead of generating baked audio tracks from prompts, AI proposes editable MIDI regions and clips ("ghost boxes") directly inside your project so you can audition them in loop, click Accept or Reject, and tweak every note yourself.

For the main DAW documentation, stock devices, WebCLAP plugin list, prerequisites, and community links, see the [upstream openDAW README](https://github.com/andremichelle/openDAW/blob/main/README.md) and [introduction.md](introduction.md).

## Plan

1. **Ghost Suggestion Layer MVP.** Track proposed `NoteRegionBox` and `NoteClipBox` entries in a sidecar `GhostRegistry` keyed by box UUID without changing box schemas. Render pending proposals as ghost boxes on the timeline and Clip Launcher, with Audition, Accept, and Reject controls.
2. **Agent and MCP Diff Bridge.** Route `UpdateTask` diffs from openDAW's `StudioScriptHost`, `AgentConnection`, and `agent-relay` into the Ghost Suggestion Layer so external AI agents propose clickable ghost boxes instead of directly mutating your song.
3. **Parallel Rewrite Lanes and Variations.** Place proposed rewrites of occupied bar ranges on parallel ghost `TrackBox` lanes under the same instrument so you can A/B compare multiple variations while looping without overwriting existing clips.
4. **Upstream-First Hygiene.** Keep fork code isolated under `packages/app/studio/src/ghost/` with minimal hook points so `ghostDAW` stays easy to sync with `upstream/main`, and open Draft PRs against `andremichelle/openDAW` first for general fixes.

See [FORK_DESIGN.md](FORK_DESIGN.md) for the living specification of all fork deviations and [FORK_AGENTS.md](FORK_AGENTS.md) for contributor and agent rules.

## Quickstart

Install the prerequisites listed in the [upstream openDAW README](https://github.com/andremichelle/openDAW/blob/main/README.md#prepare-clone-installation-and-run) (Node 23+, Rust with `wasm32-unknown-unknown` and nightly `rust-src`, and `mkcert` for optional HTTPS).

```bash
git clone --recursive https://github.com/bwplotka/ghostDAW.git
cd ghostDAW
npm install
NODE_OPTIONS="--max-old-space-size=4096" npm run build
npm run dev:studio
```

Open `http://localhost:8080` in Chrome (or forward port `8080` over SSH when building on a remote Linux host and listening locally on macOS). To enable `https://localhost:8080` for hosted cloud samples and WebCLAP plugins, run `npm run cert` (or place `localhost.pem` and `localhost-key.pem` in `certs/`).

## License

[AGPL v3 (or later)](LICENSE), inherited from upstream [openDAW](https://github.com/andremichelle/openDAW).
