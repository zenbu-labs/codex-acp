import {afterEach, describe, expect, it, vi} from 'vitest';
import {TURN_STATE_METHOD} from '../../TurnStateExtension';
import {
    sessionId,
    cwd,
    connectSession,
    turnStarted,
    turnCompleted,
    agentMessageDelta,
    itemCompleted,
    userMessageItem,
    settle,
    type PromptSession,
} from './v2-prompt-harness';

function turnStates(client: PromptSession) {
    return client.wireMessages.flatMap(message => "method" in message && message.method === TURN_STATE_METHOD ? [message.params] : []);
}

async function startPrompt(client: PromptSession) {
    const response = client.sendPrompt([{type: "text", text: "Hello"}]);
    await vi.waitFor(() => expect(client.turnStartParams).toHaveLength(1));
    client.emit(turnStarted());
    client.emit(itemCompleted(userMessageItem(client.turnStartParams[0]!["clientUserMessageId"] as string)));
    return {response};
}

function agentMessageChunks(transcript: PromptSession['transcript']) {
    return transcript.flatMap(entry => "sessionUpdate" in entry ? [entry.sessionUpdate] : [])
        .filter(update => update.sessionUpdate === "agent_message_chunk");
}

/**
 * On ACP v1, the baseline Codex-turn tracker (installed for every session, before any
 * `session/prompt` has run) now renders items for a Codex-initiated turn, reusing the same
 * `CodexEventHandler` rendering `session/prompt` uses. Previously it only tracked turn state and
 * rendered nothing, so a Codex-started turn (e.g. a `/goal` auto-continuation right after
 * `session/new`/`session/resume`) was invisible on v1.
 */
describe('agent-initiated Codex turns over ACP v1', () => {
    let closeClient: (() => void) | null = null;

    afterEach(() => {
        closeClient?.();
        closeClient = null;
    });

    it('renders items for a Codex turn that starts right after session/new, before any prompt has run', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();
        const start = client.transcript.length;

        client.emit(turnStarted());
        await settle();
        client.emit(agentMessageDelta("Working on the goal"));
        await settle();
        client.emit(turnCompleted());
        await settle();

        const transcript = client.transcript.slice(start);
        expect(agentMessageChunks(transcript)).toEqual([
            expect.objectContaining({sessionUpdate: "agent_message_chunk"}),
        ]);
    });

    it('renders items for a Codex turn that starts right after session/resume, before any prompt has run', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();
        await client.request("session/resume", {sessionId, cwd, mcpServers: []});
        const start = client.transcript.length;

        client.emit(turnStarted());
        await settle();
        client.emit(agentMessageDelta("Working on the goal"));
        await settle();
        client.emit(turnCompleted());
        await settle();

        const transcript = client.transcript.slice(start);
        expect(agentMessageChunks(transcript)).toEqual([
            expect.objectContaining({sessionUpdate: "agent_message_chunk"}),
        ]);
    });

    it('reports running and idle for a Codex turn no prompt owns', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();

        client.emit(turnStarted("turn-goal"));
        await settle();
        expect(turnStates(client)).toEqual([{sessionId, state: "running"}]);
        client.emit(agentMessageDelta("Working on the goal", "turn-goal"));
        await settle();
        client.emit(turnCompleted("turn-goal"));
        await settle();

        expect(turnStates(client)).toEqual([
            {sessionId, state: "running"},
            {sessionId, state: "idle", stopReason: "end_turn"},
        ]);
    });

    it('reports nothing for a turn a prompt owns', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();

        const {response} = await startPrompt(client);
        client.emit(turnCompleted());
        await response;
        await settle();

        expect(turnStates(client)).toEqual([]);
    });

    it('reports a Codex turn that starts after the prompt turn ended, before the prompt has answered', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();

        const {response} = await startPrompt(client);
        client.emit(turnCompleted());
        client.emit(turnStarted("turn-goal"));
        await response;
        await settle();
        expect(turnStates(client)).toEqual([{sessionId, state: "running"}]);

        client.emit(turnCompleted("turn-goal"));
        await settle();
        expect(turnStates(client)).toEqual([
            {sessionId, state: "running"},
            {sessionId, state: "idle", stopReason: "end_turn"},
        ]);
    });
});
