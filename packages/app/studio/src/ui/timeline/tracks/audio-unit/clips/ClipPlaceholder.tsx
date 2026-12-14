import {DefaultObservableValue, isDefined, Lifecycle, Nullable, Terminator} from "@opendaw/lib-std"
import {createElement, Group, replaceChildren} from "@opendaw/lib-jsx"
import {AnyClipBoxAdapter} from "@opendaw/studio-adapters"
import {Clip} from "@/ui/timeline/tracks/audio-unit/clips/Clip.tsx"
import {Project} from "@opendaw/studio-core"
import {GhostRegistry} from "@/ghost/GhostRegistry"

type Construct = {
    lifecycle: Lifecycle
    project: Project
    ghostRegistry: GhostRegistry
    adapter: DefaultObservableValue<Nullable<AnyClipBoxAdapter>>
    gridColumn: string
}

export const ClipPlaceholder = ({lifecycle, project, ghostRegistry, adapter, gridColumn}: Construct) => {
    const element: HTMLElement = <Group/>
    const terminator = lifecycle.own(new Terminator())
    lifecycle.own(
        adapter.catchupAndSubscribe(owner => {
            terminator.terminate()
            const adapter = owner.getValue()
            if (isDefined(adapter)) {
                replaceChildren(element,
                    <Clip lifecycle={terminator}
                          project={project}
                          ghostRegistry={ghostRegistry}
                          adapter={adapter}
                          gridColumn={gridColumn}/>
                )
            } else {
                replaceChildren(element,
                    <div className="placeholder" style={{gridColumn}}/>
                )
            }
        }))
    return element
}