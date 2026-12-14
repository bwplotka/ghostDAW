import {Arrays, clamp, int, isDefined, isInstanceOf, Option, UUID} from "@opendaw/lib-std"
import {ppqn, PPQN} from "@opendaw/lib-dsp"
import {BoxEditing} from "@opendaw/lib-box"
import {AudioUnitBox, NoteClipBox, NoteRegionBox, TrackBox} from "@opendaw/studio-boxes"
import {
    AudioUnitBoxAdapter,
    InstrumentFactories,
    RegionOverlap,
    TrackBoxAdapter,
    TrackType
} from "@opendaw/studio-adapters"
import {Project, RegionClipResolver} from "@opendaw/studio-core"
import {GhostEntry, GhostRegistry, ReplacedRegion} from "@/ghost/GhostRegistry"

type DemoChord = {
    readonly barOffset: int
    readonly pitches: ReadonlyArray<int>
}

export type ProposedNote = {
    readonly position: ppqn
    readonly duration: ppqn
    readonly pitch: int
    readonly velocity?: number
}

export type ProposeNotesParams = {
    readonly trackUuid?: UUID.Bytes
    readonly position: ppqn
    readonly duration: ppqn
    readonly notes: ReadonlyArray<ProposedNote>
    readonly name?: string
    readonly hue?: int
    readonly source?: string
}

const DemoProgression: ReadonlyArray<DemoChord> = [
    {barOffset: 0, pitches: [57, 60, 64, 67]},
    {barOffset: 1, pitches: [53, 57, 60, 64]},
    {barOffset: 2, pitches: [48, 52, 55, 59]},
    {barOffset: 3, pitches: [55, 59, 62, 64]}
]

export namespace GhostActions {
    const deleteEmptyTemporaryTracks = (project: Project, trackUuids: ReadonlyArray<UUID.Bytes>): void => {
        const seen = UUID.newSet<UUID.Bytes>(uuid => uuid)
        const candidates: Array<{ readonly adapter: TrackBoxAdapter, readonly unitAdapter: AudioUnitBoxAdapter }> = []
        trackUuids.forEach(trackUuid => {
            if (seen.hasKey(trackUuid)) {return}
            seen.add(trackUuid)
            project.boxGraph.findBox(trackUuid).ifSome(box => {
                if (!isInstanceOf(box, TrackBox)) {return}
                if (!box.regions.pointerHub.isEmpty() || !box.clips.pointerHub.isEmpty()) {return}
                const adapter = project.boxAdapters.adapterFor(box, TrackBoxAdapter)
                const unitAdapter = project.boxAdapters.adapterFor(adapter.audioUnit, AudioUnitBoxAdapter)
                candidates.push({adapter, unitAdapter})
            })
        })
        candidates
            .toSorted((left, right) => right.adapter.indexField.getValue() - left.adapter.indexField.getValue())
            .forEach(({adapter, unitAdapter}) => {
                if (!adapter.box.isAttached()) {return}
                if (adapter.audioUnit.tracks.pointerHub.incoming().length > 1) {
                    unitAdapter.deleteTrack(adapter)
                }
            })
    }

    const isTemporaryTrack = (registry: GhostRegistry, trackBox: TrackBox): boolean =>
        registry.entries().some(entry =>
            entry.temporaryTrack.mapOr(uuid => UUID.equals(uuid, trackBox.address.uuid), false))

    const firstNonTemporaryNoteTrack = (unitAdapter: AudioUnitBoxAdapter, registry: GhostRegistry): Option<TrackBox> => {
        const match = unitAdapter.tracks.values()
            .find(track => track.type === TrackType.Notes && !isTemporaryTrack(registry, track.box))
        return isDefined(match) ? Option.wrap(match.box) : Option.None
    }

    const resolveTargetNoteTrack = (project: Project, registry: GhostRegistry): TrackBox => {
        const focusedTrack = project.trackFocus.track
            .flatMap(track => track.type === TrackType.Notes ? Option.wrap(track) : Option.None)
        if (focusedTrack.nonEmpty()) {
            const track = focusedTrack.unwrap()
            if (!isTemporaryTrack(registry, track.box)) {return track.box}
            const unitAdapter = project.boxAdapters.adapterFor(track.audioUnit, AudioUnitBoxAdapter)
            const fallback = firstNonTemporaryNoteTrack(unitAdapter, registry)
            if (fallback.nonEmpty()) {return fallback.unwrap()}
        }
        const editingUnit = project.userEditingManager.audioUnit.get()
            .flatMap(vertex => isInstanceOf(vertex.box, AudioUnitBox) ? Option.wrap(vertex.box) : Option.None)
        if (editingUnit.nonEmpty()) {
            const unitAdapter = project.boxAdapters.adapterFor(editingUnit.unwrap(), AudioUnitBoxAdapter)
            const unitNoteTrack = firstNonTemporaryNoteTrack(unitAdapter, registry)
            if (unitNoteTrack.nonEmpty()) {return unitNoteTrack.unwrap()}
        }
        for (const unitAdapter of project.rootBoxAdapter.audioUnits.adapters()) {
            const noteTrack = firstNonTemporaryNoteTrack(unitAdapter, registry)
            if (noteTrack.nonEmpty()) {return noteTrack.unwrap()}
        }
        return project.api.createInstrument(InstrumentFactories.Vaporisateur).trackBox
    }

    const findOverlappingRegions = (trackBox: TrackBox, position: ppqn, complete: ppqn): ReadonlyArray<NoteRegionBox> => {
        const overlapping: Array<NoteRegionBox> = []
        for (const region of RegionOverlap.sortedRegions(trackBox)) {
            if (!isInstanceOf(region, NoteRegionBox)) {continue}
            const start = region.position.getValue()
            const end = start + region.duration.getValue()
            if (start < complete && end > position) {overlapping.push(region)}
        }
        return overlapping
    }

    const originalMuteState = (registry: GhostRegistry, region: NoteRegionBox): boolean => {
        for (const entry of registry.entries()) {
            const match = entry.replaced.find(item => UUID.equals(item.uuid, region.address.uuid))
            if (isDefined(match)) {return match.wasMuted}
        }
        return region.mute.getValue()
    }

    const isReferencedByOtherGhost = (registry: GhostRegistry,
                                      regionUuid: UUID.Bytes,
                                      excludedUuids: ReadonlyArray<UUID.Bytes>): boolean =>
        registry.entries().some(entry =>
            !excludedUuids.some(excluded => UUID.equals(excluded, entry.uuid))
            && entry.replaced.some(item => UUID.equals(item.uuid, regionUuid)))

    const restoreReplacedMuteState = (project: Project,
                                      registry: GhostRegistry,
                                      replaced: ReadonlyArray<ReplacedRegion>,
                                      excludedUuids: ReadonlyArray<UUID.Bytes>): void => {
        replaced.forEach(item => {
            if (isReferencedByOtherGhost(registry, item.uuid, excludedUuids)) {return}
            project.boxGraph.findBox(item.uuid).ifSome(replacedBox => {
                if (isInstanceOf(replacedBox, NoteRegionBox)) {replacedBox.mute.setValue(item.wasMuted)}
            })
        })
    }

    export const accept = (project: Project, registry: GhostRegistry, uuids: ReadonlyArray<UUID.Bytes>): int => {
        const entries: Array<GhostEntry> = []
        uuids.forEach(uuid => registry.opt(uuid).ifSome(entry => entries.push(entry)))
        if (entries.length === 0) {return 0}
        const batchUuids = entries.map(entry => entry.uuid)
        const checkpoint = isInstanceOf(project.editing, BoxEditing)
            ? Option.wrap(project.editing.checkpoint())
            : Option.None
        entries.forEach(entry => {
            const validatedTarget: { adapter: Option<TrackBoxAdapter> } = {adapter: Option.None}
            project.editing.modify(() => {
                restoreReplacedMuteState(project, registry, entry.replaced, batchUuids)
                project.boxGraph.findBox(entry.uuid).ifSome(box => {
                    if (isInstanceOf(box, NoteRegionBox)) {
                        box.mute.setValue(false)
                        if (entry.targetTrack.nonEmpty() && entry.temporaryTrack.nonEmpty()) {
                            const tempTrackUuid = entry.temporaryTrack.unwrap()
                            const stillOnTemporaryTrack = box.regions.targetVertex
                                .mapOr(vertex => UUID.equals(vertex.box.address.uuid, tempTrackUuid), false)
                            if (stillOnTemporaryTrack) {
                                entry.targetTrack.ifSome(targetTrackUuid => {
                                    project.boxGraph.findBox(targetTrackUuid).ifSome(targetTrackBox => {
                                        if (!isInstanceOf(targetTrackBox, TrackBox)) {return}
                                        const targetTrackAdapter = project.boxAdapters.adapterFor(targetTrackBox, TrackBoxAdapter)
                                        const position = box.position.getValue()
                                        const complete = position + box.duration.getValue()
                                        const solver = RegionClipResolver.fromRange(targetTrackAdapter, position, complete)
                                        box.regions.refer(targetTrackBox.regions)
                                        solver()
                                        validatedTarget.adapter = Option.wrap(targetTrackAdapter)
                                    })
                                })
                            }
                            entry.temporaryTrack.ifSome(tempUuid => deleteEmptyTemporaryTracks(project, [tempUuid]))
                        }
                    } else if (isInstanceOf(box, NoteClipBox)) {
                        box.mute.setValue(false)
                    }
                })
            })
            validatedTarget.adapter.ifSome(targetTrackAdapter => RegionClipResolver.validateTrack(targetTrackAdapter))
        })
        checkpoint.ifSome(active => active.commit())
        entries.forEach(entry => registry.remove(entry.uuid))
        return entries.length
    }

    export const reject = (project: Project, registry: GhostRegistry, uuids: ReadonlyArray<UUID.Bytes>): int => {
        const entries: Array<GhostEntry> = []
        uuids.forEach(uuid => registry.opt(uuid).ifSome(entry => entries.push(entry)))
        if (entries.length === 0) {return 0}
        const batchUuids = entries.map(entry => entry.uuid)
        project.editing.modify(() => {
            const temporaryTracks: Array<UUID.Bytes> = []
            entries.forEach(entry => {
                project.boxGraph.findBox(entry.uuid).ifSome(box => {
                    if (isInstanceOf(box, NoteRegionBox) || isInstanceOf(box, NoteClipBox)) {box.delete()}
                })
                restoreReplacedMuteState(project, registry, entry.replaced, batchUuids)
                entry.temporaryTrack.ifSome(trackUuid => temporaryTracks.push(trackUuid))
            })
            deleteEmptyTemporaryTracks(project, temporaryTracks)
        })
        entries.forEach(entry => registry.remove(entry.uuid))
        return entries.length
    }

    export const toggleAudition = (project: Project, registry: GhostRegistry, uuid: UUID.Bytes): boolean => {
        const optEntry = registry.opt(uuid)
        if (optEntry.isEmpty()) {return false}
        const entry = optEntry.unwrap()
        const optBox = project.boxGraph.findBox(entry.uuid)
        if (optBox.isEmpty()) {
            registry.remove(entry.uuid)
            return false
        }
        const box = optBox.unwrap()
        if (!isInstanceOf(box, NoteRegionBox) && !isInstanceOf(box, NoteClipBox)) {return false}
        project.editing.modify(() => {
            const nextMuted = !box.mute.getValue()
            box.mute.setValue(nextMuted)
            entry.replaced.forEach(item => {
                project.boxGraph.findBox(item.uuid).ifSome(replacedBox => {
                    if (isInstanceOf(replacedBox, NoteRegionBox)) {
                        replacedBox.mute.setValue(nextMuted ? item.wasMuted : true)
                    }
                })
            })
            if (isInstanceOf(box, NoteRegionBox)) {
                const start = box.position.getValue()
                const end = start + box.duration.getValue()
                project.timelineBox.loopArea.from.setValue(start)
                project.timelineBox.loopArea.to.setValue(end)
                project.timelineBox.loopArea.enabled.setValue(true)
            }
        })
        return true
    }

    export const needsDeletedCleanup = (project: Project,
                                        registry: GhostRegistry,
                                        entries: ReadonlyArray<GhostEntry>): boolean => {
        const excluded = entries.map(entry => entry.uuid)
        return entries.some(entry => {
            const hasMutedReplaced = entry.replaced.some(item => {
                if (isReferencedByOtherGhost(registry, item.uuid, excluded)) {return false}
                return project.boxGraph.findBox(item.uuid).mapOr(box =>
                    isInstanceOf(box, NoteRegionBox) && box.mute.getValue() !== item.wasMuted, false)
            })
            if (hasMutedReplaced) {return true}
            return entry.temporaryTrack.mapOr(trackUuid =>
                project.boxGraph.findBox(trackUuid).mapOr(box => {
                    if (!isInstanceOf(box, TrackBox)) {return false}
                    if (!box.regions.pointerHub.isEmpty() || !box.clips.pointerHub.isEmpty()) {return false}
                    const adapter = project.boxAdapters.adapterFor(box, TrackBoxAdapter)
                    return adapter.audioUnit.tracks.pointerHub.incoming().length > 1
                }, false), false)
        })
    }

    export const cleanupDeletedEntries = (project: Project,
                                          registry: GhostRegistry,
                                          entries: ReadonlyArray<GhostEntry>): void => {
        const excluded = entries.map(entry => entry.uuid)
        const temporaryTracks: Array<UUID.Bytes> = []
        entries.forEach(entry => {
            restoreReplacedMuteState(project, registry, entry.replaced, excluded)
            entry.temporaryTrack.ifSome(trackUuid => temporaryTracks.push(trackUuid))
        })
        deleteEmptyTemporaryTracks(project, temporaryTracks)
    }

    export const acceptAll = (project: Project, registry: GhostRegistry): int =>
        accept(project, registry, registry.entries().map(entry => entry.uuid))

    export const rejectAll = (project: Project, registry: GhostRegistry): int =>
        reject(project, registry, registry.entries().map(entry => entry.uuid))

    export const resolveExplicitNoteTrack = (project: Project,
                                             registry: GhostRegistry,
                                             trackUuid: UUID.Bytes): Option<TrackBox> => {
        const optBox = project.boxGraph.findBox(trackUuid)
        if (optBox.isEmpty()) {return Option.None}
        const box = optBox.unwrap()
        if (!isInstanceOf(box, TrackBox) || box.type.getValue() !== TrackType.Notes) {return Option.None}
        if (!isTemporaryTrack(registry, box)) {return Option.wrap(box)}
        const trackAdapter = project.boxAdapters.adapterFor(box, TrackBoxAdapter)
        const unitAdapter = project.boxAdapters.adapterFor(trackAdapter.audioUnit, AudioUnitBoxAdapter)
        return firstNonTemporaryNoteTrack(unitAdapter, registry)
    }

    export const proposeNotes = (project: Project,
                                 registry: GhostRegistry,
                                 params: ProposeNotesParams): Option<NoteRegionBox> => {
        const explicitTrack = isDefined(params.trackUuid)
            ? resolveExplicitNoteTrack(project, registry, params.trackUuid)
            : Option.None
        if (isDefined(params.trackUuid) && explicitTrack.isEmpty()) {return Option.None}
        const rawStart = Math.max(0, Math.round(params.position))
        const duration = Math.max(PPQN.SemiQuaver, Math.round(params.duration))
        const created: { region: Option<NoteRegionBox>, entry: Option<GhostEntry> } = {
            region: Option.None,
            entry: Option.None
        }
        project.editing.modify(() => {
            const primaryTrack = explicitTrack.unwrapOrElse(() => resolveTargetNoteTrack(project, registry))
            const hasSpace = RegionOverlap.hasSpace(project.boxAdapters, primaryTrack, rawStart, rawStart + duration)
            const target: {
                trackBox: TrackBox,
                replaced: ReadonlyArray<ReplacedRegion>,
                targetTrack: Option<UUID.Bytes>,
                temporaryTrack: Option<UUID.Bytes>
            } = (() => {
                if (hasSpace) {
                    return {
                        trackBox: primaryTrack,
                        replaced: Arrays.empty(),
                        targetTrack: Option.None,
                        temporaryTrack: Option.None
                    }
                }
                const overlapping = findOverlappingRegions(primaryTrack, rawStart, rawStart + duration)
                const replaced: ReadonlyArray<ReplacedRegion> = overlapping.map(existingRegion => ({
                    uuid: existingRegion.address.uuid,
                    wasMuted: originalMuteState(registry, existingRegion)
                }))
                overlapping.forEach(existingRegion => existingRegion.mute.setValue(true))
                const trackAdapter = project.boxAdapters.adapterFor(primaryTrack, TrackBoxAdapter)
                const ghostTrack = project.api.createNoteTrack(trackAdapter.audioUnit)
                return {
                    trackBox: ghostTrack,
                    replaced,
                    targetTrack: Option.wrap(primaryTrack.address.uuid),
                    temporaryTrack: Option.wrap(ghostTrack.address.uuid)
                }
            })()
            const region = project.api.createNoteRegion({
                trackBox: target.trackBox,
                position: rawStart,
                duration,
                name: params.name ?? "Ghost Proposal",
                hue: params.hue ?? 190
            })
            params.notes.forEach(note => {
                project.api.createNoteEvent({
                    owner: region,
                    position: Math.max(0, Math.round(note.position)),
                    duration: Math.max(1, Math.round(note.duration)),
                    pitch: clamp(Math.round(note.pitch), 0, 127),
                    velocity: clamp(note.velocity ?? 0.8, 0.01, 1.0)
                })
            })
            project.timelineBox.loopArea.from.setValue(rawStart)
            project.timelineBox.loopArea.to.setValue(rawStart + duration)
            project.timelineBox.loopArea.enabled.setValue(true)
            project.selection.deselectAll()
            project.selection.select(region)
            created.region = Option.wrap(region)
            created.entry = Option.wrap({
                uuid: region.address.uuid,
                kind: "region",
                source: params.source ?? "agent",
                replaced: target.replaced,
                targetTrack: target.targetTrack,
                temporaryTrack: target.temporaryTrack
            })
        })
        created.entry.ifSome(entry => registry.register(entry))
        return created.region
    }

    export const proposeDemoChords = (project: Project, registry: GhostRegistry,
                                      startPosition?: ppqn): Option<NoteRegionBox> => {
        const position = startPosition ?? Math.max(0, Math.floor(project.engine.position.getValue() / PPQN.Bar) * PPQN.Bar)
        const notes: Array<ProposedNote> = []
        DemoProgression.forEach(chord => {
            const chordPosition = chord.barOffset * PPQN.Bar
            chord.pitches.forEach(pitch => notes.push({
                position: chordPosition,
                duration: PPQN.Bar - PPQN.SemiQuaver,
                pitch,
                velocity: 0.72
            }))
        })
        return proposeNotes(project, registry, {
            position,
            duration: PPQN.Bar * DemoProgression.length,
            notes,
            name: "Ghost Chords (Am-F-C-G)",
            hue: 190,
            source: "demo"
        })
    }
}
