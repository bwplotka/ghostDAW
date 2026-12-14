# ghostDAW fork agent rules

This repository (`bwplotka/ghostDAW`) is a fork of [`andremichelle/openDAW`](https://github.com/andremichelle/openDAW). Every rule in upstream [AGENTS.md](AGENTS.md) still applies. Follow the fork rules below whenever developing features, fixing bugs, or reviewing changes.

## 1. Upstream-first and PR workflow

In `bwplotka/ghostDAW`, always land changes through a Pull Request against `main`. Never push commits directly to `main`.

Before coding a bug fix, performance improvement, refactor, or generally useful DAW feature, decide whether it belongs in upstream `andremichelle/openDAW`.

1. **Send upstream-eligible work as a Draft PR first.** Branch from `upstream/next-release` (matching upstream PR rules in [AGENTS.md](AGENTS.md)), implement the fix cleanly, verify all checks, and open a Draft PR against `andremichelle/openDAW`.
2. **Sync into `ghostDAW` `main` via PR afterward.** Once the upstream PR merges, pull it into `ghostDAW` through a PR against `main`. If `ghostDAW` needs the fix before upstream merges, cherry-pick it onto a branch, open a PR against `ghostDAW` `main`, and record the upstream Draft PR link in [FORK_DESIGN.md](FORK_DESIGN.md) so the local patch is dropped cleanly on the next sync.
3. **Never bundle upstreamable fixes with fork-only features.** Keep them in separate commits and branches so upstream PRs stay small and self-contained.

## 2. Keep frequent fork syncs painless

Upstream `openDAW` moves fast. Structure every fork-only change so syncing `upstream/main` stays routine and low-conflict.

1. **Isolate fork code in dedicated paths.** Put fork-only logic, state, and UI components in dedicated directories such as `packages/app/studio/src/ghost/` rather than spreading code across upstream modules.
2. **Keep upstream file edits to thin hook points.** Touch upstream files only for small registrations, CSS class toggles, menu hooks, or callbacks. Do not refactor, reformat, or rename surrounding upstream code.
3. **Avoid modifying `packages/studio/forge-boxes` schemas.** Schema changes regenerate `packages/studio/boxes/src/**` and `crates/studio-boxes/src/registry.rs`, create heavy merge conflicts, and risk breaking `.dawproject` compatibility. Prefer sidecar state keyed by box UUID (using `UUID.newSet` or `UUID.newMap`) unless a schema change is strictly required and documented in [FORK_DESIGN.md](FORK_DESIGN.md).
4. **Avoid modifying `crates/` unless required.** Keeping the Rust WebAssembly audio core identical to upstream preserves engine parity and avoids rebuild churn during syncs.
5. **Prefix fork commits clearly.** Use `ghost:` for fork-only features and `fork:` for fork plumbing or docs so `git log upstream/main..HEAD` makes every local deviation obvious.
6. **Keep `AGENTS.md` diffs tiny and treat `README.md` as fork-owned.** Put fork rules in this file and fork specs in [FORK_DESIGN.md](FORK_DESIGN.md). `README.md` holds the `ghostDAW` overview and links to upstream `README.md`.

## 3. Keep `FORK_DESIGN.md` up to date

Every commit or PR that adds, modifies, removes, or upstreams a fork deviation must update [FORK_DESIGN.md](FORK_DESIGN.md) in the same change.

Each entry in [FORK_DESIGN.md](FORK_DESIGN.md) must record:
- **Status:** `implemented` or `planned`, and whether it is `not-planned-upstream`, `candidate-for-upstream`, or `upstream-pr-open` (with PR link).
- **Why it lives in the fork:** Concrete reason it is not planned upstream or not yet upstreamed.
- **Spec and behavior:** User-facing UX, data flow, and edge cases.
- **Upstream hook points:** Exact list of upstream files touched, kept minimal for sync reviews.

## 4. Verification before committing

Run the upstream checks from [AGENTS.md](AGENTS.md) for every touched package (`npx tsc --noEmit -p packages/<path>` and `npx turbo run test --filter=@opendaw/<package>`), and verify `git diff upstream/main --stat` stays tight on upstream files.
