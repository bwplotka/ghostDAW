import {afterEach, describe, expect, it} from "vitest"
import {Arrays, isDefined, MutableObservableOption, Option, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {UpdateTask} from "@opendaw/lib-box"
import {BoxIO, TrackBox} from "@opendaw/studio-boxes"
import {AudioUnitBoxAdapter, ProjectSkeleton, TrackType} from "@opendaw/studio-adapters"
import type {Project, ProjectEnv} from "@opendaw/studio-core"
import {GhostRegistry} from "@/ghost/GhostRegistry"

if (!isDefined(Reflect.get(globalThis, "AudioWorkletNode"))) {
    Reflect.set(globalThis, "AudioWorkletNode", class {})
}

const createSampleManager = () => ({
    getOrCreate: (uuid: UUID.Bytes) => ({
        get data() {return Option.None},
        get peaks() {return Option.None},
        get uuid() {return uuid},
        get state() {return {type: "idle"} as const},
        invalidate() {},
        subscribe: () => Terminable.Empty
    }),
    record: () => {}, invalidate: () => {}, remove: () => {}, register: () => Terminable.Empty
})

const createEnv = (): ProjectEnv => ({
    audioContext: undefined,
    audioWorklets: undefined,
    sampleManager: createSampleManager(),
    soundfontManager: undefined,
    sampleService: undefined,
    soundfontService: undefined
}) as unknown as ProjectEnv

const buildProjectWithNoteTrack = async () => {
    const {Project} = await import("@opendaw/studio-core")
    const skeleton = ProjectSkeleton.empty({createDefaultUser: true, createOutputMaximizer: false})
    const {boxGraph, mandatoryBoxes: {primaryAudioUnitBox}} = skeleton
    boxGraph.beginTransaction()
    const trackBox = TrackBox.create(boxGraph, UUID.generate(), box => {
        box.type.setValue(TrackType.Notes)
        box.tracks.refer(primaryAudioUnitBox.tracks)
        box.target.refer(primaryAudioUnitBox)
    })
    boxGraph.endTransaction()
    const project = Project.fromSkeleton(createEnv(), skeleton)
    return {project, primaryAudioUnitBox, trackBox}
}

describe("GhostRegistry", () => {
    it("extracts newly created NoteRegionBox and NoteClipBox targets and drops deleted ones", () => {
        const regionUuid = UUID.generate()
        const clipUuid = UUID.generate()
        const deletedUuid = UUID.generate()
        const empty = new ArrayBuffer(0)
        const updates: ReadonlyArray<UpdateTask<BoxIO.TypeMap>> = [
            {type: "new", name: "NoteRegionBox", uuid: regionUuid, buffer: empty},
            {type: "new", name: "NoteClipBox", uuid: clipUuid, buffer: empty},
            {type: "new", name: "NoteRegionBox", uuid: deletedUuid, buffer: empty},
            {type: "new", name: "NoteEventBox", uuid: UUID.generate(), buffer: empty},
            {type: "delete", uuid: deletedUuid}
        ]
        const targets = GhostRegistry.extractNewGhostTargets(updates)
        expect(targets).toHaveLength(2)
        expect(targets.some(target => UUID.equals(target.uuid, regionUuid) && target.kind === "region")).toBe(true)
        expect(targets.some(target => UUID.equals(target.uuid, clipUuid) && target.kind === "clip")).toBe(true)
        expect(targets.some(target => UUID.equals(target.uuid, deletedUuid))).toBe(false)
    })

    it("notifies subscribers on register, remove, and clear", () => {
        const registry = new GhostRegistry()
        let notifications = 0
        const sub = registry.subscribe(() => {notifications++})
        const uuid = UUID.generate()
        registry.register({uuid, kind: "region", source: "demo", replaced: Arrays.empty(), targetTrack: Option.None, temporaryTrack: Option.None})
        expect(registry.count()).toBe(1)
        expect(registry.isGhost(uuid)).toBe(true)
        expect(registry.remove(uuid)).toBe(true)
        expect(registry.count()).toBe(0)
        expect(registry.remove(uuid)).toBe(false)
        registry.register({uuid, kind: "clip", source: "agent", replaced: Arrays.empty(), targetTrack: Option.None, temporaryTrack: Option.None})
        registry.clear()
        expect(registry.isEmpty()).toBe(true)
        expect(notifications).toBe(4)
        sub.terminate()
    })
})

describe("GhostActions", () => {
    const activeProject = new MutableObservableOption<Project>()

    afterEach(() => {
        activeProject.ifSome(project => project.terminate())
        activeProject.clear()
    })

    it("proposes demo chords directly on an empty track and accepts them cleanly", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const proposed = GhostActions.proposeDemoChords(project, registry, 0)
        expect(proposed.nonEmpty()).toBe(true)
        const region = proposed.unwrap()
        expect(registry.isGhost(region.address.uuid)).toBe(true)
        expect(region.regions.targetVertex.unwrap().box).toBe(trackBox)
        expect(project.timelineBox.loopArea.enabled.getValue()).toBe(true)
        expect(project.timelineBox.loopArea.to.getValue()).toBe(PPQN.Bar * 4)
        const accepted = GhostActions.accept(project, registry, [region.address.uuid])
        expect(accepted).toBe(1)
        expect(registry.isGhost(region.address.uuid)).toBe(false)
        expect(project.boxGraph.findBox(region.address.uuid).nonEmpty()).toBe(true)
        expect(region.mute.getValue()).toBe(false)
    })

    it("uses a parallel ghost track lane on overlap, supports A/B audition, and restores on reject", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const existingRegion = project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: 0,
            duration: PPQN.Bar * 4,
            name: "Original"
        })).unwrap("existingRegion")
        const proposed = GhostActions.proposeDemoChords(project, registry, 0)
        const ghostRegion = proposed.unwrap()
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(2)
        expect(existingRegion.mute.getValue()).toBe(true)
        expect(ghostRegion.mute.getValue()).toBe(false)
        // Toggle A/B audition: mutes ghost and unmutes original.
        expect(GhostActions.toggleAudition(project, registry, ghostRegion.address.uuid)).toBe(true)
        expect(ghostRegion.mute.getValue()).toBe(true)
        expect(existingRegion.mute.getValue()).toBe(false)
        // Reject removes the ghost region, removes the empty temporary lane, and restores original unmuted.
        expect(GhostActions.reject(project, registry, [ghostRegion.address.uuid])).toBe(1)
        expect(registry.isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostRegion.address.uuid).isEmpty()).toBe(true)
        expect(existingRegion.mute.getValue()).toBe(false)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
    })

    it("moves an accepted parallel ghost region onto the primary track and cleans up the temporary lane", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        project.editing.modify(() => {
            project.api.createNoteRegion({
                trackBox,
                position: 0,
                duration: PPQN.Bar * 4,
                name: "Original"
            })
        })
        const ghostRegion = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(2)
        expect(GhostActions.accept(project, registry, [ghostRegion.address.uuid])).toBe(1)
        expect(registry.isEmpty()).toBe(true)
        expect(ghostRegion.regions.targetVertex.unwrap().box).toBe(trackBox)
        expect(ghostRegion.mute.getValue()).toBe(false)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
    })
})
