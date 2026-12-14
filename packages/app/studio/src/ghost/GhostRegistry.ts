import {Exec, int, isNotNull, Notifier, Option, Subscription, UUID} from "@opendaw/lib-std"
import {BoxGraph, UpdateTask} from "@opendaw/lib-box"
import {BoxIO} from "@opendaw/studio-boxes"

export type GhostKind = "region" | "clip"

export type GhostEntry = {
    readonly uuid: UUID.Bytes
    readonly kind: GhostKind
    readonly source: string
    readonly replaces: Option<UUID.Bytes>
    readonly temporaryTrack: Option<UUID.Bytes>
}

export type GhostTarget = {
    readonly uuid: UUID.Bytes
    readonly kind: GhostKind
}

export class GhostRegistry {
    static extractNewGhostTargets(updates: ReadonlyArray<UpdateTask<BoxIO.TypeMap>>): ReadonlyArray<GhostTarget> {
        const created = UUID.newSet<GhostTarget>(entry => entry.uuid)
        updates.forEach(task => {
            if (task.type === "new") {
                if (task.name === "NoteRegionBox") {
                    created.add({uuid: task.uuid, kind: "region"}, true)
                } else if (task.name === "NoteClipBox") {
                    created.add({uuid: task.uuid, kind: "clip"}, true)
                }
            } else if (task.type === "delete") {
                created.removeByKeyIfExist(task.uuid)
            }
        })
        return created.values().slice()
    }

    readonly #entries = UUID.newSet<GhostEntry>(entry => entry.uuid)
    readonly #notifier = new Notifier<void>()

    register(entry: GhostEntry): void {
        this.#entries.add(entry, true)
        this.#notifier.notify()
    }

    isGhost(uuid: UUID.Bytes): boolean {return this.#entries.hasKey(uuid)}

    opt(uuid: UUID.Bytes): Option<GhostEntry> {return this.#entries.opt(uuid)}

    entries(): ReadonlyArray<GhostEntry> {return this.#entries.values().slice()}

    count(): int {return this.#entries.size()}

    isEmpty(): boolean {return this.#entries.isEmpty()}

    remove(uuid: UUID.Bytes): boolean {
        const removed = isNotNull(this.#entries.removeByKeyIfExist(uuid))
        if (removed) {this.#notifier.notify()}
        return removed
    }

    clear(): void {
        if (this.#entries.isEmpty()) {return}
        this.#entries.clear()
        this.#notifier.notify()
    }

    pruneDeleted(boxGraph: BoxGraph): int {
        const removed = this.#entries.removeByPredicate(entry => boxGraph.findBox(entry.uuid).isEmpty())
        if (removed > 0) {this.#notifier.notify()}
        return removed
    }

    subscribe(observer: Exec): Subscription {return this.#notifier.subscribe(observer)}
}
