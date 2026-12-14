import {Arrays, DefaultObservableValue, Option, Selection, Terminator} from "@opendaw/lib-std"
import {UpdateTask} from "@opendaw/lib-box"
import {BoxIO} from "@opendaw/studio-boxes"
import {AnyClipBoxAdapter, AnyRegionBoxAdapter} from "@opendaw/studio-adapters"
import {IconSymbol} from "@opendaw/studio-enums"
import {MenuItem, Project} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService"
import {ProjectProfileService} from "@/service/ProjectProfileService"
import {GhostActions} from "@/ghost/GhostActions"
import {GhostRegistry} from "@/ghost/GhostRegistry"

export class GhostService {
    readonly #service: StudioService
    readonly #registry = new GhostRegistry()
    readonly #autoGhostAgentEdits = new DefaultObservableValue<boolean>(true)
    readonly #projectLifecycle = new Terminator()

    constructor(service: StudioService) {
        this.#service = service
    }

    get registry(): GhostRegistry {return this.#registry}

    get autoGhostAgentEdits(): DefaultObservableValue<boolean> {return this.#autoGhostAgentEdits}

    acceptAll(): void {
        if (!this.#service.hasProfile) {return}
        GhostActions.acceptAll(this.#service.project, this.#registry)
    }

    rejectAll(): void {
        if (!this.#service.hasProfile) {return}
        GhostActions.rejectAll(this.#service.project, this.#registry)
    }

    bind(projectProfileService: ProjectProfileService): void {
        projectProfileService.catchupAndSubscribe(optProfile => {
            this.#projectLifecycle.terminate()
            this.#registry.clear()
            optProfile.ifSome(profile => {
                const {boxGraph} = profile.project
                this.#projectLifecycle.own(boxGraph.subscribeToAllUpdates({
                    onUpdate: update => {
                        if (update.type === "delete") {this.#registry.remove(update.uuid)}
                    }
                }))
            })
        })
    }

    registerFromAgentUpdates(updates: ReadonlyArray<UpdateTask<BoxIO.TypeMap>>): void {
        if (!this.#autoGhostAgentEdits.getValue()) {return}
        const targets = GhostRegistry.extractNewGhostTargets(updates)
        targets.forEach(({uuid, kind}) => this.#registry.register({
            uuid,
            kind,
            source: "agent",
            replaced: Arrays.empty(),
            targetTrack: Option.None,
            temporaryTrack: Option.None
        }))
    }

    studioMenuItem(): MenuItem {
        const count = this.#registry.count()
        const hasProject = this.#service.hasProfile
        return MenuItem.default({
            label: count > 0 ? `Ghost Suggestions (${count})` : "Ghost Suggestions",
            icon: IconSymbol.Robot,
            separatorBefore: true
        }).setRuntimeChildrenProcedure(parent => parent.addMenuItem(
            MenuItem.default({
                label: "Propose Ghost Chords (Demo)",
                selectable: hasProject
            }).setTriggerProcedure(() => {
                if (!this.#service.hasProfile) {return}
                GhostActions.proposeDemoChords(this.#service.project, this.#registry)
            }),
            MenuItem.default({
                label: `Accept All Ghosts (${count})`,
                selectable: hasProject && count > 0,
                separatorBefore: true
            }).setTriggerProcedure(() => {
                if (!this.#service.hasProfile) {return}
                GhostActions.acceptAll(this.#service.project, this.#registry)
            }),
            MenuItem.default({
                label: `Reject All Ghosts (${count})`,
                selectable: hasProject && count > 0
            }).setTriggerProcedure(() => {
                if (!this.#service.hasProfile) {return}
                GhostActions.rejectAll(this.#service.project, this.#registry)
            }),
            MenuItem.default({
                label: "Auto-Ghost Agent Edits",
                checked: this.#autoGhostAgentEdits.getValue(),
                separatorBefore: true
            }).setTriggerProcedure(() => this.#autoGhostAgentEdits.setValue(!this.#autoGhostAgentEdits.getValue()))
        ))
    }

    menuItemsForRegions(project: Project, selection: Selection<AnyRegionBoxAdapter>): ReadonlyArray<MenuItem> {
        const ghostUuids = selection.selected()
            .filter(region => this.#registry.isGhost(region.uuid))
            .map(region => region.uuid)
        if (ghostUuids.length === 0) {return Arrays.empty()}
        const single = ghostUuids.length === 1
        return [
            MenuItem.default({
                label: single ? "Accept Ghost" : `Accept ${ghostUuids.length} Ghosts`,
                separatorBefore: true
            }).setTriggerProcedure(() => GhostActions.accept(project, this.#registry, ghostUuids)),
            MenuItem.default({
                label: single ? "Reject Ghost" : `Reject ${ghostUuids.length} Ghosts`
            }).setTriggerProcedure(() => GhostActions.reject(project, this.#registry, ghostUuids)),
            MenuItem.default({
                label: "Toggle Ghost Audition (A/B)",
                hidden: !single
            }).setTriggerProcedure(() => GhostActions.toggleAudition(project, this.#registry, ghostUuids[0]))
        ]
    }

    menuItemsForClips(project: Project, selection: Selection<AnyClipBoxAdapter>): ReadonlyArray<MenuItem> {
        const ghostUuids = selection.selected()
            .filter(clip => this.#registry.isGhost(clip.uuid))
            .map(clip => clip.uuid)
        if (ghostUuids.length === 0) {return Arrays.empty()}
        const single = ghostUuids.length === 1
        return [
            MenuItem.default({
                label: single ? "Accept Ghost" : `Accept ${ghostUuids.length} Ghosts`,
                separatorBefore: true
            }).setTriggerProcedure(() => GhostActions.accept(project, this.#registry, ghostUuids)),
            MenuItem.default({
                label: single ? "Reject Ghost" : `Reject ${ghostUuids.length} Ghosts`
            }).setTriggerProcedure(() => GhostActions.reject(project, this.#registry, ghostUuids)),
            MenuItem.default({
                label: "Toggle Ghost Audition (A/B)",
                hidden: !single
            }).setTriggerProcedure(() => GhostActions.toggleAudition(project, this.#registry, ghostUuids[0]))
        ]
    }
}
