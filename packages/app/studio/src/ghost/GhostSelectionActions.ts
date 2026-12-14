import {clamp, Point, UUID} from "@opendaw/lib-std"
import {AnyRegionBoxAdapter} from "@opendaw/studio-adapters"
import {Project} from "@opendaw/studio-core"
import {GhostActions} from "@/ghost/GhostActions"
import {GhostRegistry} from "@/ghost/GhostRegistry"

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
                                         overlayHeight: number,
                                         barWidth: number,
                                         barHeight: number): Readonly<Point> => {
        const padding = 4
        const maxX = Math.max(padding, overlayWidth - barWidth - padding)
        const maxY = Math.max(padding, overlayHeight - barHeight - padding)
        const x = clamp(Math.floor(regionX), padding, maxX)
        const preferredY = trackTop - barHeight - padding
        const rawY = preferredY >= padding ? preferredY : trackTop + padding
        const y = clamp(Math.floor(rawY), padding, maxY)
        return {x, y}
    }
}
