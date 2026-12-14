import {Arrays, DefaultObservableValue, Option, Selection, Terminable, Terminator, UUID} from "@opendaw/lib-std"
import {ShortcutContext} from "@opendaw/lib-dom"
import {UpdateTask} from "@opendaw/lib-box"
import {BoxIO} from "@opendaw/studio-boxes"
import {AnyClipBoxAdapter, AnyRegionBoxAdapter} from "@opendaw/studio-adapters"
import {IconSymbol} from "@opendaw/studio-enums"
import {MenuItem, Project} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService"
import {ProjectProfileService} from "@/service/ProjectProfileService"
import {GhostActions} from "@/ghost/GhostActions"
import {GhostEntry, GhostRegistry} from "@/ghost/GhostRegistry"
import {GhostSelectionActions} from "@/ghost/GhostSelectionActions"
import {RegionsShortcuts} from "@/ui/shortcuts/RegionsShortcuts"

export class GhostService {
    readonly #service: StudioService
    readonly #registry = new GhostRegistry()
    readonly #known = UUID.newSet<GhostEntry>(entry => entry.uuid)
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
            this.#known.clear()
            optProfile.ifSome(profile => this.#projectLifecycle.own(this.bindProject(profile.project)))
        })
    }

    bindProject(project: Project): Terminable {
        const terminator = new Terminator()
        const {boxGraph, editing} = project
        const pendingCreates: Array<UUID.Bytes> = []
        const pendingDeletes: Array<UUID.Bytes> = []
        const pendingCleanup: Array<GhostEntry> = []
        const flushCleanup = (): void => {
            if (pendingCleanup.length === 0 || boxGraph.inTransaction()) {return}
            const entries = pendingCleanup.splice(0)
            if (GhostActions.needsDeletedCleanup(project, this.#registry, entries)) {
                editing.append(() => GhostActions.cleanupDeletedEntries(project, this.#registry, entries))
            }
        }
        const syncKnown = (): void => {
            this.#registry.entries().forEach(entry => this.#known.add(entry, true))
            this.#known.removeByPredicate(entry => !this.#registry.isGhost(entry.uuid) && boxGraph.findBox(entry.uuid).nonEmpty())
        }
        syncKnown()
        terminator.ownAll(
            this.#registry.subscribe(syncKnown),
            boxGraph.subscribeToAllUpdates({
                onUpdate: update => {
                    if (update.type === "new") {
                        pendingCreates.push(update.uuid)
                    } else if (update.type === "delete") {
                        pendingDeletes.push(update.uuid)
                    }
                }
            }),
            boxGraph.subscribeTransaction({
                onBeginTransaction: () => {
                    Arrays.clear(pendingCreates)
                    Arrays.clear(pendingDeletes)
                },
                onEndTransaction: (rolledBack: boolean) => {
                    const created = pendingCreates.splice(0)
                    const deleted = pendingDeletes.splice(0)
                    if (rolledBack) {return}
                    deleted.forEach(uuid => {
                        this.#registry.opt(uuid).ifSome(entry => {
                            this.#known.add(entry, true)
                            this.#registry.remove(uuid)
                            pendingCleanup.push(entry)
                        })
                    })
                    created.forEach(uuid => {
                        if (this.#registry.isGhost(uuid)) {return}
                        this.#known.opt(uuid).ifSome(entry => {
                            if (boxGraph.findBox(uuid).nonEmpty()) {this.#registry.register(entry)}
                        })
                    })
                    if (pendingCleanup.length > 0) {queueMicrotask(flushCleanup)}
                }
            }),
            editing.subscribe(flushCleanup)
        )
        return terminator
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

    installRegionShortcuts(shortcuts: ShortcutContext, project: Project): Terminable {
        const terminator = new Terminator()
        const options = {preventDefault: false}
        terminator.ownAll(
            shortcuts.register(RegionsShortcuts["ghost-accept"].shortcut,
                () => GhostSelectionActions.acceptSelected(project, this.#registry), options),
            shortcuts.register(RegionsShortcuts["ghost-reject"].shortcut,
                () => GhostSelectionActions.rejectSelected(project, this.#registry), options),
            shortcuts.register(RegionsShortcuts["ghost-audition"].shortcut,
                () => GhostSelectionActions.auditionSelected(project, this.#registry), options)
        )
        return terminator
    }

    #acceptRejectItems(project: Project, ghostUuids: ReadonlyArray<UUID.Bytes>, includeShortcuts: boolean): ReadonlyArray<MenuItem> {
        const single = ghostUuids.length === 1
        return [
            MenuItem.default({
                label: single ? "Accept Ghost" : `Accept ${ghostUuids.length} Ghosts`,
                shortcut: includeShortcuts ? RegionsShortcuts["ghost-accept"].shortcut.format() : undefined,
                separatorBefore: true
            }).setTriggerProcedure(() => GhostActions.accept(project, this.#registry, ghostUuids)),
            MenuItem.default({
                label: single ? "Reject Ghost" : `Reject ${ghostUuids.length} Ghosts`,
                shortcut: includeShortcuts ? RegionsShortcuts["ghost-reject"].shortcut.format() : undefined
            }).setTriggerProcedure(() => GhostActions.reject(project, this.#registry, ghostUuids))
        ]
    }

    menuItemsForRegions(project: Project, selection: Selection<AnyRegionBoxAdapter>): ReadonlyArray<MenuItem> {
        const ghostUuids = selection.selected()
            .filter(region => this.#registry.isGhost(region.uuid))
            .map(region => region.uuid)
        if (ghostUuids.length === 0) {return Arrays.empty()}
        const items = this.#acceptRejectItems(project, ghostUuids, true)
        if (ghostUuids.length !== 1) {return items}
        return [
            ...items,
            MenuItem.default({
                label: "Toggle Ghost Audition (A/B)",
                shortcut: RegionsShortcuts["ghost-audition"].shortcut.format()
            }).setTriggerProcedure(() => GhostActions.toggleAudition(project, this.#registry, ghostUuids[0]))
        ]
    }

    menuItemsForClips(project: Project, selection: Selection<AnyClipBoxAdapter>): ReadonlyArray<MenuItem> {
        const ghostUuids = selection.selected()
            .filter(clip => this.#registry.isGhost(clip.uuid))
            .map(clip => clip.uuid)
        if (ghostUuids.length === 0) {return Arrays.empty()}
        return this.#acceptRejectItems(project, ghostUuids, false)
    }
}
