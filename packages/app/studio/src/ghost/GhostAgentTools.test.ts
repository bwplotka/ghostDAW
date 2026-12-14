import {afterEach, describe, expect, it} from "vitest"
import {isDefined, MutableObservableOption, Option, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {TrackBox} from "@opendaw/studio-boxes"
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

    it("proposes notes via MCP tool, lists ghosts, auditions, and resolves them", async () => {
        const {GhostAgentTools} = await import("@/ghost/GhostAgentTools")
        const {project, primaryAudioUnitBox, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: 0,
            duration: PPQN.Bar * 2,
            name: "Existing"
        }))
        const proposeResult = GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            startBar: 0,
            durationBars: 2,
            trackUuid: UUID.toString(trackBox.address.uuid),
            name: "MCP Bassline",
            notes: [
                {beat: 0, durationBeats: 1, pitch: 45, velocity: 0.9},
                {beat: 2, durationBeats: 1, pitch: 48, velocity: 0.85}
            ]
        }).unwrap("proposeResult")
        expect(proposeResult.isError).toBe(false)
        const proposed = JSON.parse(proposeResult.text)
        expect(proposed.noteCount).toBe(2)
        expect(proposed.replacedCount).toBe(1)
        expect(proposed.targetTrackUuid).toBe(UUID.toString(trackBox.address.uuid))
        expect(proposed.temporaryTrackUuid).not.toBeNull()
        const listResult = GhostAgentTools.callTool(Option.wrap(project), registry, "list_ghosts", {}).unwrap("listResult")
        expect(listResult.isError).toBe(false)
        const listed = JSON.parse(listResult.text)
        expect(listed).toHaveLength(1)
        expect(listed[0].label).toBe("MCP Bassline")
        expect(listed[0].startBar).toBe(0)
        expect(listed[0].durationBars).toBe(2)
        const auditionResult = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "audition",
            uuid: proposed.uuid
        }).unwrap("auditionResult")
        expect(auditionResult.isError).toBe(false)
        const acceptResult = GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "accept",
            uuid: proposed.uuid
        }).unwrap("acceptResult")
        expect(acceptResult.isError).toBe(false)
        expect(JSON.parse(acceptResult.text).count).toBe(1)
        expect(registry.isEmpty()).toBe(true)
        const unitAdapter = project.boxAdapters.adapterFor(primaryAudioUnitBox, AudioUnitBoxAdapter)
        expect(unitAdapter.tracks.values()).toHaveLength(1)
    })

    it("rejects invalid payloads cleanly and formats MCP JSON config", async () => {
        const {GhostAgentTools} = await import("@/ghost/GhostAgentTools")
        const {project} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        expect(GhostAgentTools.callTool(Option.None, registry, "list_ghosts", {}).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {notes: []}).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "propose_notes", {
            notes: [{beat: 0, durationBeats: 1, pitch: 200}]
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "resolve_ghost", {
            action: "audition"
        }).unwrap().isError).toBe(true)
        expect(GhostAgentTools.callTool(Option.wrap(project), registry, "unknown_tool", {}).isEmpty()).toBe(true)
        const config = JSON.parse(GhostAgentTools.mcpConfigJson("http://127.0.0.1:8791/agent/mcp", "tok-123"))
        expect(config.mcpServers.ghostdaw.url).toBe("http://127.0.0.1:8791/agent/mcp")
        expect(config.mcpServers.ghostdaw.headers.Authorization).toBe("Bearer tok-123")
    })
})
