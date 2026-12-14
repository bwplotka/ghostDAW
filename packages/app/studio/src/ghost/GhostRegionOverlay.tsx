import css from "./GhostRegionOverlay.sass?inline"
import {isDefined, Lifecycle, Terminator} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {deferNextFrame, Events, Html} from "@opendaw/lib-dom"
import {Colors} from "@opendaw/studio-enums"
import {TimelineRange} from "@opendaw/studio-core"
import {StudioService} from "@/service/StudioService"
import {TracksManager} from "@/ui/timeline/tracks/audio-unit/TracksManager"
import {Button} from "@/ui/components/Button"
import {RegionsShortcuts} from "@/ui/shortcuts/RegionsShortcuts"
import {ShortcutTooltip} from "@/ui/shortcuts/ShortcutTooltip"
import {Layers} from "@/ui/surface/Layers"
import {Surface} from "@/ui/surface/Surface"
import {GhostSelectionActions} from "@/ghost/GhostSelectionActions"

const className = Html.adoptStyleSheet(css, "GhostRegionOverlay")

type Construct = {
    lifecycle: Lifecycle
    service: StudioService
    manager: TracksManager
    range: TimelineRange
    scrollContainer: HTMLElement
}

export const GhostRegionOverlay = ({lifecycle, service, manager, range, scrollContainer}: Construct) => {
    const {project, ghostService} = service
    const {regionSelection} = project
    const {registry} = ghostService
    const acceptLabel: HTMLElement = <span>Accept</span>
    const rejectLabel: HTMLElement = <span>Reject</span>
    const acceptButton: HTMLElement = (
        <Button lifecycle={lifecycle}
                onClick={() => {GhostSelectionActions.acceptSelected(project, registry)}}
                appearance={{
                    framed: true,
                    color: Colors.green,
                    tooltip: () => ShortcutTooltip.create("Accept ghost", RegionsShortcuts["ghost-accept"].shortcut).toString()
                }}>
            {acceptLabel}
        </Button>
    )
    const auditionButton: HTMLElement = (
        <Button lifecycle={lifecycle}
                onClick={() => {GhostSelectionActions.auditionSelected(project, registry)}}
                appearance={{
                    framed: true,
                    color: Colors.blue,
                    tooltip: () => ShortcutTooltip.create("Toggle A/B audition", RegionsShortcuts["ghost-audition"].shortcut).toString()
                }}>
            <span>A/B</span>
        </Button>
    )
    const rejectButton: HTMLElement = (
        <Button lifecycle={lifecycle}
                onClick={() => {GhostSelectionActions.rejectSelected(project, registry)}}
                appearance={{
                    framed: true,
                    color: Colors.red,
                    tooltip: () => ShortcutTooltip.create("Reject ghost", RegionsShortcuts["ghost-reject"].shortcut).toString()
                }}>
            {rejectLabel}
        </Button>
    )
    const bar: HTMLElement = (
        <div className="bar">
            <span className="badge">GHOST</span>
            {acceptButton}
            {auditionButton}
            {rejectButton}
        </div>
    )
    const container: HTMLElement = <div className={className}>{bar}</div>
    const setHidden = (hidden: boolean): void => {
        if (container.classList.contains("hidden") === hidden) {return}
        container.classList.toggle("hidden", hidden)
        if (hidden && container.isConnected && Surface.isAvailable()) {
            Layers.get(container).textTooltip.forceHide()
        }
    }
    const update = (): void => {
        const selectedGhosts = regionSelection.selected().filter(region => registry.isGhost(region.uuid))
        if (selectedGhosts.length === 0) {
            setHidden(true)
            return
        }
        const overlayRect = container.getBoundingClientRect()
        const visibleCandidate = selectedGhosts
            .map(region => ({
                region,
                optTrack: region.trackBoxAdapter.flatMap(track => manager.getByIndex(track.listIndex))
            }))
            .find(({region, optTrack}) => {
                if (optTrack.isEmpty()) {return false}
                if (!range.unitOverlaps(region.position, region.complete)) {return false}
                const trackRect = optTrack.unwrap().element.getBoundingClientRect()
                return trackRect.bottom > overlayRect.top && trackRect.top < overlayRect.bottom
            })
        if (!isDefined(visibleCandidate)) {
            setHidden(true)
            return
        }
        const {region: primary, optTrack} = visibleCandidate
        const count = selectedGhosts.length
        acceptLabel.textContent = count > 1 ? `Accept (${count})` : "Accept"
        rejectLabel.textContent = count > 1 ? `Reject (${count})` : "Reject"
        auditionButton.classList.toggle("hidden", count !== 1)
        setHidden(false)
        const trackTop = optTrack.unwrap().element.getBoundingClientRect().top - overlayRect.top
        const barWidth = Math.max(bar.offsetWidth, 160)
        const barHeight = Math.max(bar.offsetHeight, 24)
        const {x, y} = GhostSelectionActions.computeOverlayAnchor(
            range.unitToX(primary.position), trackTop, container.clientWidth, container.clientHeight, barWidth, barHeight)
        bar.style.setProperty("--ghost-x", `${x}px`)
        bar.style.setProperty("--ghost-y", `${y}px`)
    }
    const {request} = lifecycle.own(deferNextFrame(update))
    const selectedSubscriptions = lifecycle.own(new Terminator())
    const syncSelectedSubscriptions = (): void => {
        selectedSubscriptions.terminate()
        regionSelection.selected()
            .filter(region => registry.isGhost(region.uuid))
            .forEach(region => selectedSubscriptions.own(region.subscribeChange(request)))
        request()
    }
    const layoutObserver = new MutationObserver(request)
    layoutObserver.observe(scrollContainer, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"]
    })
    lifecycle.ownAll(
        Events.subscribe(bar, "pointerdown", event => event.stopPropagation()),
        regionSelection.catchupAndSubscribe({
            onSelected: syncSelectedSubscriptions,
            onDeselected: syncSelectedSubscriptions
        }),
        registry.subscribe(syncSelectedSubscriptions),
        range.subscribe(request),
        Events.subscribe(scrollContainer, "scroll", request),
        Html.watchResize(container, request),
        {terminate: () => layoutObserver.disconnect()}
    )
    syncSelectedSubscriptions()
    update()
    return container
}
