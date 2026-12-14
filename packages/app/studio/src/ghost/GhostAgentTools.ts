import {isInstanceOf, isNotNull, isNotUndefined, Option, UUID} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {NoteClipBox, NoteRegionBox} from "@opendaw/studio-boxes"
import {Project} from "@opendaw/studio-core"
import type {AgentTool} from "@/script/AgentTexts"
import {GhostActions, ProposedNote} from "@/ghost/GhostActions"
import {GhostRegistry} from "@/ghost/GhostRegistry"

export type GhostToolResult = {
    readonly text: string
    readonly isError: boolean
}

const ok = (payload: unknown): GhostToolResult => ({text: JSON.stringify(payload, null, 2), isError: false})
const fail = (message: string): GhostToolResult => ({text: message, isError: true})

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && isNotNull(value) && !Array.isArray(value)

const readNumber = (record: Record<string, unknown>, key: string): Option<number> => {
    const value = Reflect.get(record, key)
    return typeof value === "number" && Number.isFinite(value) ? Option.wrap(value) : Option.None
}

const readString = (record: Record<string, unknown>, key: string): Option<string> => {
    const value = Reflect.get(record, key)
    return typeof value === "string" ? Option.wrap(value) : Option.None
}

const MaxStartBar = 4096
const MaxDurationBars = 256
const MaxBeats = MaxDurationBars * 4
const MaxNotes = 4096

const parseUuid = (raw: string): Option<UUID.Bytes> =>
    UUID.validateString(raw) ? Option.wrap(UUID.parse(raw)) : Option.None

const parseNotes = (raw: unknown): Option<ReadonlyArray<ProposedNote>> => {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MaxNotes) {return Option.None}
    const notes: Array<ProposedNote> = []
    for (const item of raw) {
        if (!isRecord(item)) {return Option.None}
        const beat = readNumber(item, "beat")
        const durationBeats = readNumber(item, "durationBeats")
        const pitch = readNumber(item, "pitch")
        if (beat.isEmpty() || durationBeats.isEmpty() || pitch.isEmpty()) {return Option.None}
        if (beat.unwrap() < 0 || beat.unwrap() > MaxBeats
            || durationBeats.unwrap() <= 0 || durationBeats.unwrap() > MaxBeats
            || !Number.isInteger(pitch.unwrap()) || pitch.unwrap() < 0 || pitch.unwrap() > 127) {
            return Option.None
        }
        const rawVelocity = Reflect.get(item, "velocity")
        const velocity = readNumber(item, "velocity")
        if (isNotUndefined(rawVelocity) && (velocity.isEmpty() || velocity.unwrap() < 0.01 || velocity.unwrap() > 1.0)) {
            return Option.None
        }
        notes.push({
            position: Math.round(beat.unwrap() * PPQN.Quarter),
            duration: Math.max(1, Math.round(durationBeats.unwrap() * PPQN.Quarter)),
            pitch: pitch.unwrap(),
            velocity: velocity.unwrapOrUndefined()
        })
    }
    return Option.wrap(notes)
}

export namespace GhostAgentTools {
    export const Instructions: string = [
        "ghostDAW mode: you are an interactive musical co-pilot proposing editable ghost boxes for the user to audition, accept, or reject.",
        "Prefer propose_notes for proposing MIDI chords, melodies, basslines, or drum patterns so the proposal lands as a dashed ghost box without overwriting existing clips.",
        "Use list_ghosts to inspect pending ghost suggestions and resolve_ghost when the user asks to accept, reject, or A/B audition specific ghost boxes."
    ].join("\n")

    export const Tools: ReadonlyArray<AgentTool> = [
        {
            name: "propose_notes",
            description: "Proposes a MIDI note region as a pending ghost suggestion on the target or focused note track. " +
                "Automatically uses a parallel ghost lane and mutes overlapping regions when the bar range is occupied, and enables loop playback over the proposed range.",
            inputSchema: {
                type: "object",
                properties: {
                    startBar: {type: "number", minimum: 0, description: "0-based bar position. Defaults to playhead bar."},
                    durationBars: {type: "number", exclusiveMinimum: 0, description: "Length in bars. Defaults to 4."},
                    trackUuid: {type: "string", description: "Optional TrackBox UUID. Defaults to focused or first note track."},
                    name: {type: "string", description: "Label shown on the ghost box."},
                    notes: {
                        type: "array",
                        minItems: 1,
                        items: {
                            type: "object",
                            properties: {
                                beat: {type: "number", minimum: 0, description: "0-based quarter-note offset inside the region."},
                                durationBeats: {type: "number", exclusiveMinimum: 0, description: "Note length in quarter notes."},
                                pitch: {type: "integer", minimum: 0, maximum: 127, description: "MIDI pitch (60 = C4)."},
                                velocity: {type: "number", minimum: 0.01, maximum: 1.0, description: "Normalized velocity (0.01-1.0)."}
                            },
                            required: ["beat", "durationBeats", "pitch"]
                        }
                    }
                },
                required: ["notes"]
            }
        },
        {
            name: "list_ghosts",
            description: "Lists currently pending ghost suggestions with bar position, duration, mute state, label, and track UUIDs.",
            inputSchema: {type: "object", properties: {}}
        },
        {
            name: "resolve_ghost",
            description: "Accepts, rejects, or toggles A/B audition on a pending ghost suggestion (or all pending ghosts when uuid is omitted for accept/reject).",
            inputSchema: {
                type: "object",
                properties: {
                    action: {type: "string", enum: ["accept", "reject", "audition"]},
                    uuid: {type: "string", description: "Ghost box UUID. Required for audition; optional for accept/reject."}
                },
                required: ["action"]
            }
        }
    ]

    export const mcpConfigJson = (url: string, token: string): string => JSON.stringify({
        mcpServers: {
            ghostdaw: {
                url,
                headers: {
                    Authorization: `Bearer ${token}`
                }
            }
        }
    }, null, 2)

    export const isGhostTool = (name: string): boolean =>
        name === "propose_notes" || name === "list_ghosts" || name === "resolve_ghost"

    export const isMutatingTool = (name: string): boolean =>
        name === "propose_notes" || name === "resolve_ghost"

    export const callTool = (optProject: Option<Project>,
                             registry: GhostRegistry,
                             name: string,
                             args: unknown): Option<GhostToolResult> => {
        if (!isGhostTool(name)) {return Option.None}
        if (optProject.isEmpty()) {return Option.wrap(fail("No project is open in ghostDAW."))}
        const project = optProject.unwrap()
        if (name === "list_ghosts") {
            const items = registry.entries().flatMap(entry =>
                project.boxGraph.findBox(entry.uuid).match({
                    none: () => [],
                    some: box => {
                        if (isInstanceOf(box, NoteRegionBox)) {
                            return [{
                                uuid: UUID.toString(entry.uuid),
                                kind: entry.kind,
                                source: entry.source,
                                label: box.label.getValue(),
                                muted: box.mute.getValue(),
                                startBar: box.position.getValue() / PPQN.Bar,
                                durationBars: box.duration.getValue() / PPQN.Bar,
                                trackUuid: box.regions.targetVertex.mapOr(vertex => UUID.toString(vertex.box.address.uuid), null),
                                targetTrackUuid: entry.targetTrack.mapOr(uuid => UUID.toString(uuid), null),
                                temporaryTrackUuid: entry.temporaryTrack.mapOr(uuid => UUID.toString(uuid), null),
                                replacedCount: entry.replaced.length
                            }]
                        }
                        if (isInstanceOf(box, NoteClipBox)) {
                            return [{
                                uuid: UUID.toString(entry.uuid),
                                kind: entry.kind,
                                source: entry.source,
                                label: box.label.getValue(),
                                muted: box.mute.getValue(),
                                durationBars: box.duration.getValue() / PPQN.Bar,
                                trackUuid: box.clips.targetVertex.mapOr(vertex => UUID.toString(vertex.box.address.uuid), null),
                                replacedCount: 0
                            }]
                        }
                        return []
                    }
                }))
            return Option.wrap(ok(items))
        }
        if (!isRecord(args)) {return Option.wrap(fail(`${name} expects an object argument.`))}
        if (name === "propose_notes") {
            const notes = parseNotes(Reflect.get(args, "notes"))
            if (notes.isEmpty()) {
                return Option.wrap(fail(`propose_notes requires 1-${MaxNotes} notes with beat/durationBeats in [0, ${MaxBeats}], integer pitch in [0, 127], and optional velocity in [0.01, 1.0].`))
            }
            const rawStartBar = Reflect.get(args, "startBar")
            const optStartBar = readNumber(args, "startBar")
            if (isNotUndefined(rawStartBar) && optStartBar.isEmpty()) {
                return Option.wrap(fail("startBar must be a finite number."))
            }
            const rawDurationBars = Reflect.get(args, "durationBars")
            const optDurationBars = readNumber(args, "durationBars")
            if (isNotUndefined(rawDurationBars) && optDurationBars.isEmpty()) {
                return Option.wrap(fail("durationBars must be a finite number."))
            }
            const rawTrackUuidArg = Reflect.get(args, "trackUuid")
            const rawTrackUuid = readString(args, "trackUuid")
            if (isNotUndefined(rawTrackUuidArg) && rawTrackUuid.isEmpty()) {
                return Option.wrap(fail("trackUuid must be a UUID string."))
            }
            const rawNameArg = Reflect.get(args, "name")
            const optName = readString(args, "name")
            if (isNotUndefined(rawNameArg) && optName.isEmpty()) {
                return Option.wrap(fail("name must be a string."))
            }
            const startBar = optStartBar.unwrapOrElse(() =>
                Math.max(0, Math.floor(project.engine.position.getValue() / PPQN.Bar)))
            const durationBars = optDurationBars.unwrapOrElse(4)
            if (startBar < 0 || startBar > MaxStartBar || durationBars <= 0 || durationBars > MaxDurationBars) {
                return Option.wrap(fail(`startBar must be in [0, ${MaxStartBar}] and durationBars must be in (0, ${MaxDurationBars}].`))
            }
            const trackUuid = rawTrackUuid.flatMap(parseUuid)
            if (rawTrackUuid.nonEmpty() && trackUuid.isEmpty()) {
                return Option.wrap(fail(`Invalid trackUuid: ${rawTrackUuid.unwrap()}`))
            }
            if (trackUuid.nonEmpty() && GhostActions.resolveExplicitNoteTrack(project, registry, trackUuid.unwrap()).isEmpty()) {
                return Option.wrap(fail(`trackUuid does not reference a note TrackBox: ${rawTrackUuid.unwrap()}`))
            }
            const proposed = GhostActions.proposeNotes(project, registry, {
                trackUuid: trackUuid.unwrapOrUndefined(),
                position: Math.round(startBar * PPQN.Bar),
                duration: Math.round(durationBars * PPQN.Bar),
                notes: notes.unwrap(),
                name: optName.unwrapOrElse("Ghost Proposal"),
                source: "agent"
            })
            if (proposed.isEmpty()) {return Option.wrap(fail("Could not create ghost note region."))}
            const region = proposed.unwrap()
            const entry = registry.opt(region.address.uuid)
            return Option.wrap(ok({
                uuid: UUID.toString(region.address.uuid),
                trackUuid: region.regions.targetVertex.mapOr(vertex => UUID.toString(vertex.box.address.uuid), null),
                targetTrackUuid: entry.flatMap(item => item.targetTrack).mapOr(uuid => UUID.toString(uuid), null),
                temporaryTrackUuid: entry.flatMap(item => item.temporaryTrack).mapOr(uuid => UUID.toString(uuid), null),
                replacedCount: entry.mapOr(item => item.replaced.length, 0),
                startBar: region.position.getValue() / PPQN.Bar,
                durationBars: region.duration.getValue() / PPQN.Bar,
                noteCount: notes.unwrap().length
            }))
        }
        const action = readString(args, "action")
        if (action.isEmpty()) {return Option.wrap(fail("resolve_ghost requires action: accept, reject, or audition."))}
        const rawUuidArg = Reflect.get(args, "uuid")
        const rawUuid = readString(args, "uuid")
        if (isNotUndefined(rawUuidArg) && rawUuid.isEmpty()) {
            return Option.wrap(fail("uuid must be a UUID string."))
        }
        const parsedUuid = rawUuid.flatMap(parseUuid)
        if (rawUuid.nonEmpty() && parsedUuid.isEmpty()) {
            return Option.wrap(fail(`Invalid uuid: ${rawUuid.unwrap()}`))
        }
        const verb = action.unwrap()
        if (verb === "audition") {
            if (parsedUuid.isEmpty()) {return Option.wrap(fail("resolve_ghost with action 'audition' requires uuid."))}
            const toggled = GhostActions.toggleAudition(project, registry, parsedUuid.unwrap())
            return Option.wrap(toggled ? ok({action: "audition", uuid: rawUuid.unwrap()}) : fail("Ghost suggestion not found."))
        }
        if (verb === "accept") {
            const count = parsedUuid.nonEmpty()
                ? GhostActions.accept(project, registry, [parsedUuid.unwrap()])
                : GhostActions.acceptAll(project, registry)
            return Option.wrap(ok({action: "accept", count}))
        }
        if (verb === "reject") {
            const count = parsedUuid.nonEmpty()
                ? GhostActions.reject(project, registry, [parsedUuid.unwrap()])
                : GhostActions.rejectAll(project, registry)
            return Option.wrap(ok({action: "reject", count}))
        }
        return Option.wrap(fail(`Unknown resolve_ghost action: ${verb}`))
    }
}
