import {afterEach, describe, expect, it} from "vitest"
import {Arrays, isDefined, MutableObservableOption, Option, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {UpdateTask} from "@opendaw/lib-box"
import {BoxIO, TrackBox} from "@opendaw/studio-boxes"
import {AudioUnitBoxAdapter, ProjectSkeleton, TrackBoxAdapter, TrackType} from "@opendaw/studio-adapters"
import type {Project, ProjectEnv} from "@opendaw/studio-core"
import type {StudioService} from "@/service/StudioService"
import type {ProjectProfileService} from "@/service/ProjectProfileService"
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

    afterEach(async () => {
        const {StudioPreferences} = await import("@opendaw/studio-core")
        StudioPreferences.settings.editing["overlapping-regions-behaviour"] = "clip"
        activeProject.ifSome(project => project.terminate())
        activeProject.clear()
    })

    it("proposes demo chords directly on an empty track and reverts in one undo step", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const region = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        expect(registry.isGhost(region.address.uuid)).toBe(true)
        expect(region.regions.targetVertex.unwrap().box).toBe(trackBox)
        expect(project.timelineBox.loopArea.enabled.getValue()).toBe(true)
        expect(project.timelineBox.loopArea.to.getValue()).toBe(PPQN.Bar * 4)
        expect(project.editing.undo()).toBe(true)
        expect(project.boxGraph.findBox(region.address.uuid).isEmpty()).toBe(true)
        expect(project.editing.redo()).toBe(true)
        expect(project.boxGraph.findBox(region.address.uuid).nonEmpty()).toBe(true)
        expect(GhostActions.accept(project, registry, [region.address.uuid])).toBe(1)
        expect(registry.isGhost(region.address.uuid)).toBe(false)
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
        const ghostRegion = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(2)
        expect(existingRegion.mute.getValue()).toBe(true)
        expect(ghostRegion.mute.getValue()).toBe(false)
        expect(GhostActions.toggleAudition(project, registry, ghostRegion.address.uuid)).toBe(true)
        expect(ghostRegion.mute.getValue()).toBe(true)
        expect(existingRegion.mute.getValue()).toBe(false)
        expect(GhostActions.reject(project, registry, [ghostRegion.address.uuid])).toBe(1)
        expect(registry.isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostRegion.address.uuid).isEmpty()).toBe(true)
        expect(existingRegion.mute.getValue()).toBe(false)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
    })

    it.each(["clip", "push-existing", "keep-existing"] as const)(
        "accepts a muted parallel ghost cleanly under %s overlap mode", async mode => {
            const {RegionClipResolver, StudioPreferences} = await import("@opendaw/studio-core")
            const {GhostActions} = await import("@/ghost/GhostActions")
            StudioPreferences.settings.editing["overlapping-regions-behaviour"] = mode
            const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
            activeProject.wrap(project)
            const registry = new GhostRegistry()
            const original = project.editing.modify(() => project.api.createNoteRegion({
                trackBox,
                position: 0,
                duration: PPQN.Bar * 4,
                name: "Original"
            })).unwrap("original")
            const ghostRegion = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
            GhostActions.toggleAudition(project, registry, ghostRegion.address.uuid)
            expect(ghostRegion.mute.getValue()).toBe(true)
            expect(GhostActions.accept(project, registry, [ghostRegion.address.uuid])).toBe(1)
            expect(registry.isEmpty()).toBe(true)
            expect(project.boxGraph.findBox(original.address.uuid).isEmpty()).toBe(true)
            expect(ghostRegion.regions.targetVertex.unwrap().box).toBe(trackBox)
            expect(ghostRegion.mute.getValue()).toBe(false)
            const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
            expect(unitAdapter.tracks.values()).toHaveLength(1)
            expect(() => RegionClipResolver.validateTracks(unitAdapter.tracks.values())).not.toThrow()
        })

    it("preserves original mute state across multiple and partial overlapping regions", async () => {
        const {RegionClipResolver} = await import("@opendaw/studio-core")
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const preMuted = project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: 0,
            duration: PPQN.Bar * 2,
            mute: true,
            name: "PreMuted"
        })).unwrap("preMuted")
        const partial = project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: PPQN.Bar * 2,
            duration: PPQN.Bar * 4,
            mute: false,
            name: "Partial"
        })).unwrap("partial")
        const ghostA = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        expect(preMuted.mute.getValue()).toBe(true)
        expect(partial.mute.getValue()).toBe(true)
        const ghostB = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        // Rejecting ghostA must not unmute partial while ghostB still covers it.
        expect(GhostActions.reject(project, registry, [ghostA.address.uuid])).toBe(1)
        expect(partial.mute.getValue()).toBe(true)
        // Accepting ghostB clips partial at bar 4 and restores partial's unmuted state on its remainder.
        expect(GhostActions.accept(project, registry, [ghostB.address.uuid])).toBe(1)
        expect(partial.mute.getValue()).toBe(false)
        expect(partial.position.getValue()).toBe(PPQN.Bar * 4)
        expect(project.boxGraph.findBox(preMuted.address.uuid).isEmpty()).toBe(true)
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(() => RegionClipResolver.validateTracks(unitAdapter.tracks.values())).not.toThrow()
    })

    it("skips temporary ghost tracks when proposing again and handles acceptAll and rejectAll", async () => {
        const {RegionClipResolver} = await import("@opendaw/studio-core")
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: 0,
            duration: PPQN.Bar * 8,
            name: "Base"
        }))
        const firstGhost = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        const tempTrackUuid = registry.opt(firstGhost.address.uuid).unwrap().temporaryTrack.unwrap()
        const tempTrackBox = project.boxGraph.findBox(tempTrackUuid).unwrap().asBox(TrackBox)
        project.trackFocus.track.wrap(project.boxAdapters.adapterFor(tempTrackBox, TrackBoxAdapter))
        const secondGhost = GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4).unwrap()
        expect(registry.opt(secondGhost.address.uuid).unwrap().targetTrack.unwrap()).toEqual(trackBox.address.uuid)
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(3)
        expect(GhostActions.rejectAll(project, registry)).toBe(2)
        expect(registry.isEmpty()).toBe(true)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
        GhostActions.proposeDemoChords(project, registry, 0)
        GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4)
        expect(GhostActions.acceptAll(project, registry)).toBe(2)
        expect(registry.isEmpty()).toBe(true)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
        expect(() => RegionClipResolver.validateTracks(unitAdapter.tracks.values())).not.toThrow()
    })

    it("accepts and rejects NoteClipBox ghost suggestions", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const clipA = project.editing.modify(() => {
            const clip = project.api.createNoteClip(trackBox, 0, {name: "Ghost Clip A"})
            clip.mute.setValue(true)
            return clip
        }).unwrap("clipA")
        const clipB = project.editing.modify(() => project.api.createNoteClip(trackBox, 1, {name: "Ghost Clip B"})).unwrap("clipB")
        registry.register({uuid: clipA.address.uuid, kind: "clip", source: "agent", replaced: Arrays.empty(), targetTrack: Option.None, temporaryTrack: Option.None})
        registry.register({uuid: clipB.address.uuid, kind: "clip", source: "agent", replaced: Arrays.empty(), targetTrack: Option.None, temporaryTrack: Option.None})
        expect(GhostActions.accept(project, registry, [clipA.address.uuid])).toBe(1)
        expect(clipA.mute.getValue()).toBe(false)
        expect(registry.isGhost(clipA.address.uuid)).toBe(false)
        expect(GhostActions.reject(project, registry, [clipB.address.uuid])).toBe(1)
        expect(project.boxGraph.findBox(clipB.address.uuid).isEmpty()).toBe(true)
        expect(registry.isEmpty()).toBe(true)
    })
})

describe("GhostService", () => {
    const activeProject = new MutableObservableOption<Project>()

    afterEach(() => {
        activeProject.ifSome(project => project.terminate())
        activeProject.clear()
    })

    it("handles rollback, undo/redo, direct deletion cleanup, and project switch", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {GhostService} = await import("@/ghost/GhostService")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const profileOpt = new MutableObservableOption<{ readonly project: Project }>({project})
        const service = new GhostService({hasProfile: true, project} as unknown as StudioService)
        service.bind(profileOpt as unknown as ProjectProfileService)
        const original = project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: 0,
            duration: PPQN.Bar * 4,
            name: "Original"
        })).unwrap("original")
        const ghost = GhostActions.proposeDemoChords(project, service.registry, 0).unwrap()
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(service.registry.isGhost(ghost.address.uuid)).toBe(true)
        // Rolled-back transaction must not drop the ghost from registry.
        project.boxGraph.beginTransaction()
        ghost.delete()
        project.boxGraph.abortTransaction()
        expect(service.registry.isGhost(ghost.address.uuid)).toBe(true)
        // Manual direct delete cleans up replaced mute state and temporary track, and undo restores the ghost.
        project.editing.modify(() => project.boxGraph.findBox(ghost.address.uuid).unwrap("restoredGhost").delete())
        expect(service.registry.isEmpty()).toBe(true)
        expect(original.mute.getValue()).toBe(false)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
        expect(project.editing.undo()).toBe(true)
        expect(service.registry.isGhost(ghost.address.uuid)).toBe(true)
        expect(original.mute.getValue()).toBe(true)
        expect(unitAdapter.tracks.values()).toHaveLength(2)
        // registerFromAgentUpdates respects autoGhostAgentEdits toggle.
        const agentUuid = UUID.generate()
        const agentUpdates: ReadonlyArray<UpdateTask<BoxIO.TypeMap>> = [
            {type: "new", name: "NoteClipBox", uuid: agentUuid, buffer: new ArrayBuffer(0)}
        ]
        service.autoGhostAgentEdits.setValue(false)
        service.registerFromAgentUpdates(agentUpdates)
        expect(service.registry.isGhost(agentUuid)).toBe(false)
        service.autoGhostAgentEdits.setValue(true)
        service.registerFromAgentUpdates(agentUpdates)
        expect(service.registry.isGhost(agentUuid)).toBe(true)
        // Switching/closing project clears registry.
        profileOpt.clear()
        expect(service.registry.isEmpty()).toBe(true)
    })
})
