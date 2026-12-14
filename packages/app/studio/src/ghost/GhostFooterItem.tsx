import {createElement} from "@opendaw/lib-jsx"
import {Lifecycle} from "@opendaw/lib-std"
import {Events} from "@opendaw/lib-dom"
import {StudioService} from "@/service/StudioService"
import {FooterItem} from "@/ui/FooterItem"

type Construct = {
    lifecycle: Lifecycle
    service: StudioService
}

export const GhostFooterItem = ({lifecycle, service}: Construct) => (
    <FooterItem title="Ghosts" minWidth="9ch" className="clickable" onInit={({component, value}) => {
        component.title = "Pending ghost suggestions. Click to accept all, Shift+Click to reject all."
        const {ghostService} = service
        const update = () => {
            const count = ghostService.registry.count()
            value.textContent = `${count} pending`
            component.classList.toggle("hidden", count === 0)
        }
        lifecycle.ownAll(
            ghostService.registry.subscribe(update),
            Events.subscribe(component, "click", event => {
                if (!service.hasProfile) {return}
                if (event.shiftKey) {
                    ghostService.rejectAll()
                } else {
                    ghostService.acceptAll()
                }
            }))
        update()
    }}/>
)
