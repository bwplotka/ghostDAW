import {Key, Shortcut, ShortcutDefinitions, ShortcutValidator} from "@opendaw/lib-dom"
import {CommonShortcuts} from "@/ui/shortcuts/CommonShortcuts"

export const RegionsShortcutsFactory = ShortcutValidator.validate({
    "reverse-audio": {
        shortcut: Shortcut.of(Key.KeyV, {shift: true}),
        description: "Reverse selected audio clips or regions"
    },
    "duplicate-regions": {
        shortcut: Shortcut.of(Key.KeyD, {ctrl: true}),
        description: "Duplicate selected regions"
    },
    ...CommonShortcuts.Selection,
    ...CommonShortcuts.Snapping,
    "toggle-mute": {
        shortcut: Shortcut.of(Key.KeyM),
        description: "Toggle mute"
    },
    "loop-selection": {
        shortcut: Shortcut.of(Key.KeyL, {ctrl: true, shift: true}),
        description: "Loop selected regions"
    },
    "ghost-accept": {
        shortcut: Shortcut.of(Key.Enter),
        description: "Accept selected ghost suggestions"
    },
    "ghost-reject": {
        shortcut: Shortcut.of(Key.Escape),
        description: "Reject selected ghost suggestions"
    },
    "ghost-audition": {
        shortcut: Shortcut.of(Key.KeyB, {alt: true}),
        description: "Toggle A/B audition on selected ghost suggestion"
    }
})

export const RegionsShortcuts = ShortcutDefinitions.copy(RegionsShortcutsFactory)