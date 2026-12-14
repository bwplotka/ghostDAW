import {afterEach, describe, expect, it} from "vitest"
import {Arrays, isDefined, isInstanceOf, MutableObservableOption, Option, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {NoteEventBox, NoteEventCollectionBox, NoteRegionBox, TrackBox} from "@opendaw/studio-boxes"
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

describe("GhostAgentTools", () => {
    const activeProject = new MutableObservableOption<Project>()

    afterEach(() => {
        activeProject.ifSome(project => project.terminate())
        activeProject.clear()
    })

    it("proposes notes with exact NoteEventBox values, routes trackUuid, auditions, and accepts", async () => {
        const {GhostAgentTools} = await import("@/ghost/GhostAgentTools")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const secondTrack = project.editing.modify(() => project.api.createNoteTrack(primaryAudioUnitBox)).unwrap("secondTrack")
        const existing = project.editing.modify(() => project.api.createNoteRegion({
            trackBox: secondTrack,
            position: 0,
            duration: PPQN.Bar * 2,
            name: "Existing"
        })).unwrap("existing")
        const proposeResult = GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 0,
            durationBars: 2,
            trackUuid: UUID.toString(secondTrack.address.uuid),
            name: "MCP Bassline",
            notes: [
                {beat: 0, durationBeats: 1, pitch: 45, velocity: 0.9},
                {beat: 2, durationBeats: 1.5, pitch: 48, velocity: 0.65}
            ]
        }).unwrap("proposeResult")
        expect(proposeResult.isError).toBe(false)
        const proposed = JSON.parse(proposeResult.text)
        expect(proposed.noteCount).toBe(2)
        expect(proposed.replacedCount).toBe(1)
        expect(proposed.targetTrackUuid).toBe(UUID.toString(secondTrack.address.uuid))
        expect(proposed.temporaryTrackUuid).not.toBeNull()
        const regionBox = project.boxGraph.findBox(UUID.parse(proposed.uuid)).unwrap().asBox(NoteRegionBox)
        const collection = regionBox.events.targetVertex.unwrap().box.asBox(NoteEventCollectionBox)
        const createdNotes = collection.events.pointerHub.incoming()
            .map(pointer => pointer.box)
            .filter((box): box is NoteEventBox => isInstanceOf(box, NoteEventBox))
            .toSorted((left, right) => left.position.getValue() - right.position.getValue())
        expect(createdNotes).toHaveLength(2)
        expect(createdNotes[0].position.getValue()).toBe(0)
        expect(createdNotes[0].duration.getValue()).toBe(PPQN.Quarter)
        expect(createdNotes[0].pitch.getValue()).toBe(45)
        expect(createdNotes[0].velocity.getValue()).toBeCloseTo(0.9, 5)
        expect(createdNotes[1].position.getValue()).toBe(PPQN.Quarter * 2)
        expect(createdNotes[1].duration.getValue()).toBe(Math.round(PPQN.Quarter * 1.5))
        expect(createdNotes[1].pitch.getValue()).toBe(48)
        expect(createdNotes[1].velocity.getValue()).toBeCloseTo(0.65, 5)
        expect(existing.mute.getValue()).toBe(true)
        expect(regionBox.mute.getValue()).toBe(false)
        const auditionResult = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "audition",
            uuid: proposed.uuid
        }).unwrap("auditionResult")
        expect(auditionResult.isError).toBe(false)
        expect(regionBox.mute.getValue()).toBe(true)
        expect(existing.mute.getValue()).toBe(false)
        const listResult = GhostAgentTools.callTool(Option.wrap(project), registry, "list_ghosts", {}).unwrap("listResult")
        expect(listResult.isError).toBe(false)
        const listed = JSON.parse(listResult.text)
        expect(listed).toHaveLength(1)
        expect(listed[0].label).toBe("MCP Bassline")
        expect(listed[0].muted).toBe(true)
        expect(listed[0].targetTrackUuid).toBe(UUID.toString(secondTrack.address.uuid))
        const acceptResult = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "accept",
            uuid: proposed.uuid
        }).unwrap("acceptResult")
        expect(acceptResult.isError).toBe(false)
        expect(JSON.parse(acceptResult.text).count).toBe(1)
        expect(registry.isEmpty()).toBe(true)
        expect(regionBox.regions.targetVertex.unwrap().box).toBe(secondTrack)
        expect(trackBox.regions.pointerHub.isEmpty()).toBe(true)
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(2)
    })

    it("lists NoteClipBox ghosts and handles single reject plus bulk accept and reject", async () => {
        const {GhostAgentTools} = await import("@/ghost/GhostAgentTools")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const clip = project.editing.modify(() => project.api.createNoteClip(trackBox, 0, {name: "Ghost Clip"})).unwrap("clip")
        registry.register({
            uuid: clip.address.uuid,
            kind: "clip",
            source: "agent",
            replaced: Arrays.empty(),
            targetTrack: Option.None,
            temporaryTrack: Option.None
        })
        const listed = JSON.parse(GhostAgentTools.callTool(Option.wrap(project), registry, "list_ghosts", {}).unwrap().text)
        expect(listed).toHaveLength(1)
        expect(listed[0].kind).toBe("clip")
        expect(listed[0].label).toBe("Ghost Clip")
        const rejectClip = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "reject",
            uuid: UUID.toString(clip.address.uuid)
        }).unwrap()
        expect(rejectClip.isError).toBe(false)
        expect(JSON.parse(rejectClip.text).count).toBe(1)
        expect(project.boxGraph.findBox(clip.address.uuid).isEmpty()).toBe(true)
        GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 0,
            durationBars: 1,
            notes: [{beat: 0, durationBeats: 1, pitch: 60}]
        })
        GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 2,
            durationBars: 1,
            notes: [{beat: 0, durationBeats: 1, pitch: 64}]
        })
        const bulkReject = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {action: "reject"}).unwrap()
        expect(bulkReject.isError).toBe(false)
        expect(JSON.parse(bulkReject.text).count).toBe(2)
        expect(registry.isEmpty()).toBe(true)
        GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 0,
            durationBars: 1,
            notes: [{beat: 0, durationBeats: 1, pitch: 60}]
        })
        const bulkAccept = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {action: "accept"}).unwrap()
        expect(bulkAccept.isError).toBe(false)
        expect(JSON.parse(bulkAccept.text).count).toBe(1)
        expect(registry.isEmpty()).toBe(true)
    })

    it("rejects invalid payloads, wrong optional types, non-note trackUuid, and formats MCP JSON", async () => {
        const {GhostAgentTools} = await import("@/ghost/GhostAgentTools")
        const {project, primaryAudioUnitBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const validNote = [{beat: 0, durationBeats: 1, pitch: 60}]
        expect(GhostAgentTools.callTool(Option.None, registry, "list_ghosts", {}).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {notes: []}).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            notes: [{beat: 0, durationBeats: 1, pitch: 200}]
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            notes: [{beat: 0, durationBeats: 1, pitch: 60, velocity: 100}]
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 999999,
            notes: validNote
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: null,
            notes: validNote
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            trackUuid: UUID.toString(primaryAudioUnitBox.address.uuid),
            notes: validNote
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            trackUuid: UUID.toString(UUID.generate()),
            notes: validNote
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "audition"
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "reject",
            uuid: null
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "accept",
            uuid: 123
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "unknown_tool", {}).isEmpty()).toBe(true)
        const config = JSON.parse(GhostAgentTools.mcpConfigJson("http://127.0.0.1:8791/agent/mcp", "tok-123"))
        expect(config.mcpServers.ghostdaw.url).toBe("http://127.0.0.1:8791/agent/mcp")
        expect(config.mcpServers.ghostdaw.headers.Authorization).toBe("Bearer tok-123")
    })
})
