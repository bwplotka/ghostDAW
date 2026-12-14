import {int, isDefined, isInstanceOf, Option, UUID} from "@opendaw/lib-std"
import {ppqn, PPQN} from "@opendaw/lib-dsp"
import {AudioUnitBox, NoteClipBox, NoteRegionBox, TrackBox} from "@opendaw/studio-boxes"
import {
    AudioUnitBoxAdapter,
    InstrumentFactories,
    NoteRegionBoxAdapter,
    RegionAdapters,
    RegionOverlap,
    TrackBoxAdapter,
    TrackType
} from "@opendaw/studio-adapters"
import {Project, RegionClipResolver} from "@opendaw/studio-core"
import {GhostEntry, GhostRegistry} from "@/ghost/GhostRegistry"

type DemoChord = {
    readonly barOffset: int
    readonly pitches: ReadonlyArray<int>
}

const DemoProgression: ReadonlyArray<DemoChord> = [
    {barOffset: 0, pitches: [57, 60, 64, 67]},
    {barOffset: 1, pitches: [53, 57, 60, 64]},
    {barOffset: 2, pitches: [48, 52, 55, 59]},
    {barOffset: 3, pitches: [55, 59, 62, 64]}
]

export namespace GhostActions {
    const deleteTemporaryTrackIfEmpty = (project: Project, optTrackUuid: Option<UUID.Bytes>): void => {
        optTrackUuid.ifSome(trackUuid => {
            project.boxGraph.findBox(trackUuid).ifSome(box => {
                if (!isInstanceOf(box, TrackBox)) {return}
                if (!box.regions.pointerHub.isEmpty() || !box.clips.pointerHub.isEmpty()) {return}
                const trackAdapter = project.boxAdapters.adapterFor(box, TrackBoxAdapter)
                const audioUnitAdapter = project.boxAdapters.adapterFor(trackAdapter.audioUnit, AudioUnitBoxAdapter)
                if (audioUnitAdapter.tracks.values().length > 1) {audioUnitAdapter.deleteTrack(trackAdapter)}
            })
        })
    }

    const resolveTargetNoteTrack = (project: Project): TrackBox => {
        const focusedTrack = project.trackFocus.track
            .flatMap(track => track.type === TrackType.Notes ? Option.wrap(track.box) : Option.None)
        if (focusedTrack.nonEmpty()) {return focusedTrack.unwrap()}
        const editingUnit = project.userEditingManager.audioUnit.get()
            .flatMap(vertex => isInstanceOf(vertex.box, AudioUnitBox) ? Option.wrap(vertex.box) : Option.None)
        if (editingUnit.nonEmpty()) {
            const unitAdapter = project.boxAdapters.adapterFor(editingUnit.unwrap(), AudioUnitBoxAdapter)
            const unitNoteTrack = unitAdapter.tracks.values().find(track => track.type === TrackType.Notes)
            if (isDefined(unitNoteTrack)) {return unitNoteTrack.box}
        }
        for (const unitAdapter of project.rootBoxAdapter.audioUnits.adapters()) {
            const noteTrack = unitAdapter.tracks.values().find(track => track.type === TrackType.Notes)
            if (isDefined(noteTrack)) {return noteTrack.box}
        }
        return project.api.createInstrument(InstrumentFactories.Vaporisateur).trackBox
    }

    const findFirstOverlappingRegion = (trackBox: TrackBox,
                                        position: ppqn, complete: ppqn): Option<NoteRegionBox> => {
        const regions = RegionOverlap.sortedRegions(trackBox)
        for (const region of regions) {
            if (!isInstanceOf(region, NoteRegionBox)) {continue}
            const start = region.position.getValue()
            const end = start + region.duration.getValue()
            if (start < complete && end > position) {return Option.wrap(region)}
        }
        return Option.None
    }

    export const accept = (project: Project, registry: GhostRegistry, uuids: ReadonlyArray<UUID.Bytes>): int => {
        const entries: Array<GhostEntry> = []
        uuids.forEach(uuid => registry.opt(uuid).ifSome(entry => entries.push(entry)))
        if (entries.length === 0) {return 0}
        const checkpoint = project.editing.checkpoint()
        entries.forEach(entry => {
            const validatedTarget: { adapter: Option<TrackBoxAdapter> } = {adapter: Option.None}
            project.editing.modify(() => {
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
                            deleteTemporaryTrackIfEmpty(project, entry.temporaryTrack)
                        }
                    } else if (isInstanceOf(box, NoteClipBox)) {
                        box.mute.setValue(false)
                    }
                })
            })
            validatedTarget.adapter.ifSome(targetTrackAdapter => RegionClipResolver.validateTrack(targetTrackAdapter))
        })
        checkpoint.commit()
        entries.forEach(entry => registry.remove(entry.uuid))
        return entries.length
    }

    export const reject = (project: Project, registry: GhostRegistry, uuids: ReadonlyArray<UUID.Bytes>): int => {
        const entries: Array<GhostEntry> = []
        uuids.forEach(uuid => registry.opt(uuid).ifSome(entry => entries.push(entry)))
        if (entries.length === 0) {return 0}
        project.editing.modify(() => {
            entries.forEach(entry => {
                project.boxGraph.findBox(entry.uuid).ifSome(box => {
                    if (isInstanceOf(box, NoteRegionBox) || isInstanceOf(box, NoteClipBox)) {box.delete()}
                })
                entry.replaces.ifSome(replacedUuid => {
                    project.boxGraph.findBox(replacedUuid).ifSome(replacedBox => {
                        if (isInstanceOf(replacedBox, NoteRegionBox)) {replacedBox.mute.setValue(false)}
                    })
                })
                deleteTemporaryTrackIfEmpty(project, entry.temporaryTrack)
            })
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
            entry.replaces.ifSome(replacedUuid => {
                project.boxGraph.findBox(replacedUuid).ifSome(replacedBox => {
                    if (isInstanceOf(replacedBox, NoteRegionBox)) {replacedBox.mute.setValue(!nextMuted)}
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

    export const acceptAll = (project: Project, registry: GhostRegistry): int =>
        accept(project, registry, registry.entries().map(entry => entry.uuid))

    export const rejectAll = (project: Project, registry: GhostRegistry): int =>
        reject(project, registry, registry.entries().map(entry => entry.uuid))

    export const proposeDemoChords = (project: Project, registry: GhostRegistry,
                                      startPosition?: ppqn): Option<NoteRegionBox> => {
        const rawStart = startPosition ?? Math.max(0, Math.floor(project.engine.position.getValue() / PPQN.Bar) * PPQN.Bar)
        const duration = PPQN.Bar * DemoProgression.length
        const created: { region: Option<NoteRegionBox>, entry: Option<GhostEntry> } = {
            region: Option.None,
            entry: Option.None
        }
        project.editing.modify(() => {
            const primaryTrack = resolveTargetNoteTrack(project)
            const hasSpace = RegionOverlap.hasSpace(project.boxAdapters, primaryTrack, rawStart, rawStart + duration)
            const target: {
                trackBox: TrackBox,
                replaces: Option<UUID.Bytes>,
                targetTrack: Option<UUID.Bytes>,
                temporaryTrack: Option<UUID.Bytes>
            } = (() => {
                if (hasSpace) {
                    return {
                        trackBox: primaryTrack,
                        replaces: Option.None,
                        targetTrack: Option.None,
                        temporaryTrack: Option.None
                    }
                }
                const overlap = findFirstOverlappingRegion(primaryTrack, rawStart, rawStart + duration)
                overlap.ifSome(existingRegion => existingRegion.mute.setValue(true))
                const trackAdapter = project.boxAdapters.adapterFor(primaryTrack, TrackBoxAdapter)
                const ghostTrack = project.api.createNoteTrack(trackAdapter.audioUnit)
                return {
                    trackBox: ghostTrack,
                    replaces: overlap.map(existingRegion => existingRegion.address.uuid),
                    targetTrack: Option.wrap(primaryTrack.address.uuid),
                    temporaryTrack: Option.wrap(ghostTrack.address.uuid)
                }
            })()
            const region = project.api.createNoteRegion({
                trackBox: target.trackBox,
                position: rawStart,
                duration,
                name: "Ghost Chords (Am-F-C-G)",
                hue: 190
            })
            DemoProgression.forEach(chord => {
                const chordPosition = chord.barOffset * PPQN.Bar
                chord.pitches.forEach(pitch => {
                    project.api.createNoteEvent({
                        owner: region,
                        position: chordPosition,
                        duration: PPQN.Bar - PPQN.SemiQuaver,
                        pitch,
                        velocity: 0.72
                    })
                })
            })
            project.timelineBox.loopArea.from.setValue(rawStart)
            project.timelineBox.loopArea.to.setValue(rawStart + duration)
            project.timelineBox.loopArea.enabled.setValue(true)
            created.region = Option.wrap(region)
            created.entry = Option.wrap({
                uuid: region.address.uuid,
                kind: "region",
                source: "demo",
                replaces: target.replaces,
                targetTrack: target.targetTrack,
                temporaryTrack: target.temporaryTrack
            })
        })
        created.entry.ifSome(entry => registry.register(entry))
        created.region.ifSome(region => {
            const adapter = RegionAdapters.for(project.boxAdapters, region)
            if (isInstanceOf(adapter, NoteRegionBoxAdapter)) {
                project.regionSelection.deselectAll()
                project.regionSelection.select(adapter)
            }
        })
        return created.region
    }
}
