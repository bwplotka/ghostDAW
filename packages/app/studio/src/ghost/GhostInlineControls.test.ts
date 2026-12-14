import {afterEach, describe, expect, it} from "vitest"
import {isDefined, MutableObservableOption, Option, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {TrackBox} from "@opendaw/studio-boxes"
import {ProjectSkeleton, TrackType} from "@opendaw/studio-adapters"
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
    return {project, trackBox}
}

describe("GhostSelectionActions", () => {
    const activeProject = new MutableObservableOption<Project>()

    afterEach(() => {
        activeProject.ifSome(project => project.terminate())
        activeProject.clear()
    })

    it("returns false when no ghost regions are selected so shortcuts fall through", async () => {
        const {GhostSelectionActions} = await import("@/ghost/GhostSelectionActions")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        project.editing.modify(() => {
            const normal = project.api.createNoteRegion({trackBox, position: 0, duration: PPQN.Bar})
            project.selection.select(normal)
        })
        expect(GhostSelectionActions.acceptSelected(project, registry)).toBe(false)
        expect(GhostSelectionActions.rejectSelected(project, registry)).toBe(false)
        expect(GhostSelectionActions.auditionSelected(project, registry)).toBe(false)
    })

    it("auditions, accepts, and rejects selected ghost regions", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {GhostSelectionActions} = await import("@/ghost/GhostSelectionActions")
        const {project} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const first = GhostActions.proposeDemoChords(project, registry, 0).unwrap()
        expect(GhostSelectionActions.auditionSelected(project, registry)).toBe(true)
        expect(first.mute.getValue()).toBe(true)
        expect(GhostSelectionActions.acceptSelected(project, registry)).toBe(true)
        expect(first.mute.getValue()).toBe(false)
        expect(registry.isEmpty()).toBe(true)
        const second = GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4).unwrap()
        expect(GhostSelectionActions.rejectSelected(project, registry)).toBe(true)
        expect(project.boxGraph.findBox(second.address.uuid).isEmpty()).toBe(true)
        expect(registry.isEmpty()).toBe(true)
    })

    it("clamps overlay anchor horizontally and vertically inside viewport bounds", async () => {
        const {GhostSelectionActions} = await import("@/ghost/GhostSelectionActions")
        expect(GhostSelectionActions.computeOverlayAnchor(120, 80, 600, 400, 180, 24)).toEqual({x: 120, y: 52})
        expect(GhostSelectionActions.computeOverlayAnchor(550, 80, 600, 400, 180, 24)).toEqual({x: 416, y: 52})
        expect(GhostSelectionActions.computeOverlayAnchor(-20, 10, 600, 400, 180, 24)).toEqual({x: 4, y: 14})
        expect(GhostSelectionActions.computeOverlayAnchor(120, -30, 600, 400, 180, 24)).toEqual({x: 120, y: 4})
        expect(GhostSelectionActions.computeOverlayAnchor(120, 500, 600, 400, 180, 24)).toEqual({x: 120, y: 372})
    })
})
