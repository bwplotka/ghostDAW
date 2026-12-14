import {clamp, UUID} from "@opendaw/lib-std"
import {AnyRegionBoxAdapter} from "@opendaw/studio-adapters"
import {Project} from "@opendaw/studio-core"
import {GhostActions} from "@/ghost/GhostActions"
import {GhostRegistry} from "@/ghost/GhostRegistry"

export type OverlayAnchor = {
    readonly x: number
    readonly y: number
}

export namespace GhostSelectionActions {
    export const selectedGhostUuids = (selected: ReadonlyArray<AnyRegionBoxAdapter>,
                                       registry: GhostRegistry): ReadonlyArray<UUID.Bytes> =>
        selected
            .filter(region => registry.isGhost(region.uuid))
            .map(region => region.uuid)

    export const acceptSelected = (project: Project, registry: GhostRegistry): boolean => {
        const uuids = selectedGhostUuids(project.regionSelection.selected(), registry)
        if (uuids.length === 0) {return false}
        return GhostActions.accept(project, registry, uuids) > 0
    }

    export const rejectSelected = (project: Project, registry: GhostRegistry): boolean => {
        const uuids = selectedGhostUuids(project.regionSelection.selected(), registry)
        if (uuids.length === 0) {return false}
        return GhostActions.reject(project, registry, uuids) > 0
    }

    export const auditionSelected = (project: Project, registry: GhostRegistry): boolean => {
        const uuids = selectedGhostUuids(project.regionSelection.selected(), registry)
        if (uuids.length !== 1) {return false}
        return GhostActions.toggleAudition(project, registry, uuids[0])
    }

    export const computeOverlayAnchor = (regionX: number,
                                         trackTop: number,
                                         overlayWidth: number,
                                         barWidth: number,
                                         barHeight: number): OverlayAnchor => {
        const padding = 4
        const maxX = Math.max(padding, overlayWidth - barWidth - padding)
        const x = clamp(Math.floor(regionX), padding, maxX)
        const above = trackTop - barHeight - padding
        const y = above >= padding ? above : trackTop + padding
        return {x, y}
    }
}
