// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {Exec, isNotNull, Nullable, Procedure} from "@opendaw/lib-std"
import type {StudioService} from "@/service/StudioService"

vi.mock("@/script/StudioScriptHost", () => ({StudioScriptHost: {create: vi.fn()}}))
vi.mock("@/script/AgentTaskDialog", () => ({AgentTaskDialog: {show: vi.fn(() => ({terminate: vi.fn()}))}}))
vi.mock("@/script/AgentTask", () => ({AgentTask: vi.fn()}))

import {AgentConnection} from "@/script/AgentConnection"

class MockWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    static readonly instances: Array<MockWebSocket> = []

    readonly url: string
    readonly sent: Array<string> = []
    readyState: number = MockWebSocket.CONNECTING
    closed: boolean = false
    onopen: Nullable<Exec> = null
    onmessage: Nullable<Procedure<MessageEvent>> = null
    onclose: Nullable<Procedure<CloseEvent>> = null

    constructor(url: string) {
        this.url = url
        MockWebSocket.instances.push(this)
    }

    send(data: string): void {this.sent.push(data)}

    close(): void {
        this.closed = true
        this.readyState = MockWebSocket.CLOSED
    }

    emitOpen(): void {
        this.readyState = MockWebSocket.OPEN
        if (isNotNull(this.onopen)) {this.onopen()}
    }

    emitMessage(payload: unknown): void {
        if (isNotNull(this.onmessage)) {
            this.onmessage(new MessageEvent("message", {data: JSON.stringify(payload)}))
        }
    }

    emitClose(code: number): void {
        this.readyState = MockWebSocket.CLOSED
        if (isNotNull(this.onclose)) {this.onclose(new CloseEvent("close", {code}))}
    }
}

const createService = (): StudioService => Object.create(null)

describe("AgentConnection", () => {
    beforeEach(() => {
        localStorage.clear()
        MockWebSocket.instances.length = 0
        vi.useFakeTimers()
        vi.stubGlobal("WebSocket", MockWebSocket)
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it("persists enabled state on server connect and auto-reconnects when a valid token is stored", () => {
        const first = new AgentConnection(createService())
        expect(first.state.getValue()).toBe("off")
        expect(MockWebSocket.instances).toHaveLength(0)
        first.connect("server")
        expect(localStorage.getItem(AgentConnection.EnabledKey)).toBe("true")
        expect(localStorage.getItem(AgentConnection.ModeKey)).toBe("server")
        expect(first.state.getValue()).toBe("waiting")
        expect(MockWebSocket.instances).toHaveLength(1)
        const firstSocket = MockWebSocket.instances[0]
        expect(firstSocket.url).toBe(AgentConnection.ServerUrl)
        firstSocket.emitOpen()
        expect(JSON.parse(firstSocket.sent[0])).toEqual({type: "hello", token: null})
        firstSocket.emitMessage({type: "token", token: "tok-abc", expires: Date.now() + 60_000})
        expect(first.state.getValue()).toBe("connected")
        const second = new AgentConnection(createService())
        expect(second.state.getValue()).toBe("waiting")
        expect(MockWebSocket.instances).toHaveLength(2)
        const secondSocket = MockWebSocket.instances[1]
        expect(secondSocket.url).toBe(AgentConnection.ServerUrl)
        secondSocket.emitOpen()
        expect(JSON.parse(secondSocket.sent[0])).toEqual({type: "hello", token: "tok-abc"})
    })

    it("does not auto-reconnect in server mode without a valid token", () => {
        localStorage.setItem(AgentConnection.EnabledKey, "true")
        localStorage.setItem(AgentConnection.ModeKey, "server")
        const missing = new AgentConnection(createService())
        expect(missing.state.getValue()).toBe("off")
        expect(MockWebSocket.instances).toHaveLength(0)
        localStorage.setItem(AgentConnection.TokenKey, JSON.stringify({token: "old", expires: Date.now() - 1000}))
        const expired = new AgentConnection(createService())
        expect(expired.state.getValue()).toBe("off")
        expect(MockWebSocket.instances).toHaveLength(0)
    })

    it("persists enabled state on local connect and auto-reconnects on construction", () => {
        const first = new AgentConnection(createService())
        first.connect("local")
        expect(localStorage.getItem(AgentConnection.EnabledKey)).toBe("true")
        expect(localStorage.getItem(AgentConnection.ModeKey)).toBe("local")
        expect(MockWebSocket.instances).toHaveLength(1)
        expect(MockWebSocket.instances[0].url).toBe(AgentConnection.LocalUrl)
        const second = new AgentConnection(createService())
        expect(second.state.getValue()).toBe("waiting")
        expect(MockWebSocket.instances).toHaveLength(2)
        expect(MockWebSocket.instances[1].url).toBe(AgentConnection.LocalUrl)
    })

    it("clears enabled state on disconnect so a new instance stays off", () => {
        const first = new AgentConnection(createService())
        first.connect("local")
        expect(localStorage.getItem(AgentConnection.EnabledKey)).toBe("true")
        first.disconnect()
        expect(first.state.getValue()).toBe("off")
        expect(localStorage.getItem(AgentConnection.EnabledKey)).toBeNull()
        const second = new AgentConnection(createService())
        expect(second.state.getValue()).toBe("off")
        expect(MockWebSocket.instances).toHaveLength(1)
    })

    it("stops retrying on replaced close code without clearing enabled state, while retrying on normal drop", () => {
        const connection = new AgentConnection(createService())
        connection.connect("local")
        const initialSocket = MockWebSocket.instances[0]
        initialSocket.emitOpen()
        expect(connection.state.getValue()).toBe("connected")
        initialSocket.emitClose(1006)
        expect(connection.state.getValue()).toBe("waiting")
        expect(MockWebSocket.instances).toHaveLength(1)
        vi.advanceTimersByTime(AgentConnection.RetryMillis)
        expect(MockWebSocket.instances).toHaveLength(2)
        const retriedSocket = MockWebSocket.instances[1]
        retriedSocket.emitOpen()
        expect(connection.state.getValue()).toBe("connected")
        retriedSocket.emitClose(AgentConnection.ReplacedCode)
        expect(connection.state.getValue()).toBe("off")
        expect(localStorage.getItem(AgentConnection.EnabledKey)).toBe("true")
        vi.advanceTimersByTime(AgentConnection.RetryMillis * 5)
        expect(MockWebSocket.instances).toHaveLength(2)
    })
})
