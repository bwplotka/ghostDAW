// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from "vitest"
import {Arrays, MutableObservableOption, Option, Selection, Terminable, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {ShortcutManager} from "@opendaw/lib-dom"
import {TrackBox} from "@opendaw/studio-boxes"
import {AnyClipBoxAdapter, NoteClipBoxAdapter, ProjectSkeleton, TrackType} from "@opendaw/studio-adapters"
import type {Project, ProjectEnv} from "@opendaw/studio-core"
import type {StudioService} from "@/service/StudioService"
import {GhostRegistry} from "@/ghost/GhostRegistry"

vi.hoisted(() => {
    if (!("AudioWorkletNode" in globalThis)) {
        Reflect.set(globalThis, "AudioWorkletNode", class {})
    }
})

vi.mock("@opendaw/lib-dom", async importOriginal => {
    const original = await importOriginal<typeof import("@opendaw/lib-dom")>()
    return {
        ...original,
        Html: {...original.Html, adoptStyleSheet: (_css: string, prefix?: string) => prefix ?? "C"}
    }
})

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
        const first = GhostActions.proposeDemoChords(project, registry, 0).unwrap("first")
        expect(GhostSelectionActions.auditionSelected(project, registry)).toBe(true)
        expect(first.mute.getValue()).toBe(true)
        expect(GhostSelectionActions.acceptSelected(project, registry)).toBe(true)
        expect(project.boxGraph.findBox(first.address.uuid).nonEmpty()).toBe(true)
        expect(first.mute.getValue()).toBe(false)
        expect(registry.isEmpty()).toBe(true)
        const second = GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4).unwrap("second")
        expect(GhostSelectionActions.rejectSelected(project, registry)).toBe(true)
        expect(project.boxGraph.findBox(second.address.uuid).isEmpty()).toBe(true)
        expect(registry.isEmpty()).toBe(true)
    })

    it("handles multi-ghost and mixed ghost-plus-normal selections safely", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {GhostSelectionActions} = await import("@/ghost/GhostSelectionActions")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const registry = new GhostRegistry()
        const normal = project.editing.modify(() => project.api.createNoteRegion({
            trackBox,
            position: PPQN.Bar * 12,
            duration: PPQN.Bar * 2,
            name: "KeepMe"
        })).unwrap("normal")
        const ghostA = GhostActions.proposeDemoChords(project, registry, 0).unwrap("ghostA")
        const ghostB = GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4).unwrap("ghostB")
        project.selection.deselectAll()
        project.selection.select(normal, ghostA, ghostB)
        expect(GhostSelectionActions.auditionSelected(project, registry)).toBe(false)
        expect(GhostSelectionActions.rejectSelected(project, registry)).toBe(true)
        expect(registry.isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostA.address.uuid).isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostB.address.uuid).isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(normal.address.uuid).nonEmpty()).toBe(true)
        const ghostC = GhostActions.proposeDemoChords(project, registry, 0).unwrap("ghostC")
        const ghostD = GhostActions.proposeDemoChords(project, registry, PPQN.Bar * 4).unwrap("ghostD")
        project.selection.deselectAll()
        project.selection.select(normal, ghostC, ghostD)
        expect(GhostSelectionActions.acceptSelected(project, registry)).toBe(true)
        expect(registry.isEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostC.address.uuid).nonEmpty()).toBe(true)
        expect(project.boxGraph.findBox(ghostD.address.uuid).nonEmpty()).toBe(true)
        expect(project.boxGraph.findBox(normal.address.uuid).nonEmpty()).toBe(true)
    })

    it("dispatches region shortcuts through Surface.dispatchGlobalKey and builds region and clip menu items", async () => {
        const {GhostActions} = await import("@/ghost/GhostActions")
        const {GhostService} = await import("@/ghost/GhostService")
        const {Surface} = await import("@/ui/surface/Surface")
        const {project, trackBox} = await buildProjectWithNoteTrack()
        activeProject.wrap(project)
        const ghostService = new GhostService({hasProfile: true, project} as unknown as StudioService)
        const element = document.createElement("div")
        element.tabIndex = -1
        document.body.appendChild(element)
        element.focus()
        const shortcuts = ShortcutManager.get().createContext(element, "Regions")
        const installed = ghostService.installRegionShortcuts(shortcuts, project)
        const managerSub = Surface.subscribeKeyboard("keydown", event => {
            if (ShortcutManager.get().handleEvent(event)) {event.preventDefault()}
        }, 10)
        let fallbackCount = 0
        const fallbackSub = Surface.subscribeKeyboard("keydown", () => {fallbackCount++}, 0)
        try {
            // Without a ghost selected, KeyY falls through without preventing default.
            const normalEvent = new KeyboardEvent("keydown", {key: "y", code: "KeyY", cancelable: true})
            Surface.dispatchGlobalKey("keydown", normalEvent)
            expect(normalEvent.defaultPrevented).toBe(false)
            expect(fallbackCount).toBe(1)
            const ghostA = GhostActions.proposeDemoChords(project, ghostService.registry, 0).unwrap("ghostA")
            const regionItems = ghostService.menuItemsForRegions(project, project.regionSelection)
            expect(regionItems).toHaveLength(3)
            // KeyB toggles audition on selected ghost.
            Surface.dispatchGlobalKey("keydown", new KeyboardEvent("keydown", {key: "b", code: "KeyB", cancelable: true}))
            expect(ghostA.mute.getValue()).toBe(true)
            // Escape blurs focus and must not reject the ghost.
            Surface.dispatchGlobalKey("keydown", new KeyboardEvent("keydown", {key: "Escape", code: "Escape", cancelable: true}))
            expect(project.boxGraph.findBox(ghostA.address.uuid).nonEmpty()).toBe(true)
            expect(ghostService.registry.isGhost(ghostA.address.uuid)).toBe(true)
            // Re-focus and accept with KeyY.
            element.focus()
            Surface.dispatchGlobalKey("keydown", new KeyboardEvent("keydown", {key: "y", code: "KeyY", cancelable: true}))
            expect(ghostService.registry.isGhost(ghostA.address.uuid)).toBe(false)
            expect(project.boxGraph.findBox(ghostA.address.uuid).nonEmpty()).toBe(true)
            // Reject a second ghost with KeyN.
            const ghostB = GhostActions.proposeDemoChords(project, ghostService.registry, PPQN.Bar * 4).unwrap("ghostB")
            Surface.dispatchGlobalKey("keydown", new KeyboardEvent("keydown", {key: "n", code: "KeyN", cancelable: true}))
            expect(project.boxGraph.findBox(ghostB.address.uuid).isEmpty()).toBe(true)
            expect(ghostService.registry.isEmpty()).toBe(true)
            // Verify clip context menu omits redundant audition item.
            const clipBox = project.editing.modify(() => project.api.createNoteClip(trackBox, 0, {name: "Ghost Clip"})).unwrap("clipBox")
            ghostService.registry.register({
                uuid: clipBox.address.uuid,
                kind: "clip",
                source: "agent",
                replaced: Arrays.empty(),
                targetTrack: Option.None,
                temporaryTrack: Option.None
            })
            const clipAdapter = project.boxAdapters.adapterFor(clipBox, NoteClipBoxAdapter)
            const clipSelection = {selected: () => [clipAdapter]} as unknown as Selection<AnyClipBoxAdapter>
            expect(ghostService.menuItemsForClips(project, clipSelection)).toHaveLength(2)
        } finally {
            fallbackSub.terminate()
            managerSub.terminate()
            installed.terminate()
            shortcuts.terminate()
            element.remove()
        }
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
