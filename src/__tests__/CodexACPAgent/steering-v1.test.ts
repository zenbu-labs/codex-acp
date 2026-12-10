import {afterEach, describe, expect, it, vi} from 'vitest';
import {SESSION_STEERING_METHOD} from '../../AcpExtensions';
import {
    sessionId,
    connectSession,
    userMessageItem,
    itemStarted,
    itemCompleted,
    turnStarted,
    turnCompleted,
    settle,
    type PromptSession,
    type TranscriptEntry,
} from './v2-prompt-harness';

function userMessageChunks(transcript: TranscriptEntry[]) {
    return transcript.flatMap(entry => "sessionUpdate" in entry ? [entry.sessionUpdate] : [])
        .filter(update => update.sessionUpdate === "user_message_chunk");
}

/** Overrides `turn/steer` to capture the `clientUserMessageId` it was sent. */
function captureSteerClientId(client: PromptSession): {captured: () => string} {
    let captured: string | null = null;
    client.setCodexResponse("turn/steer", async (params) => {
        captured = (params as {clientUserMessageId: string}).clientUserMessageId;
        return {};
    });
    return {
        captured: () => {
            if (captured === null) {
                throw new Error("turn/steer was not called yet");
            }
            return captured;
        },
    };
}

/** Runs a normal prompt to completion, so the steer goes into a turn Codex starts on its own. */
async function runPromptToCompletion(client: PromptSession) {
    const response = client.sendPrompt([{type: "text", text: "Hello"}]);
    await vi.waitFor(() => expect(client.turnStartParams).toHaveLength(1));
    const clientUserMessageId = client.turnStartParams[0]!["clientUserMessageId"] as string;
    client.emit(turnStarted());
    client.emit(itemCompleted(userMessageItem(clientUserMessageId)));
    client.emit(turnCompleted());
    await response;
    await settle();
}

describe('_session/steering over ACP v1', () => {
    let closeClient: (() => void) | null = null;

    afterEach(() => {
        closeClient?.();
        closeClient = null;
        vi.clearAllMocks();
    });

    it('sends the landed steer as a user_message_chunk with the client\'s messageId', async () => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();
        await runPromptToCompletion(client);
        const steerClientId = captureSteerClientId(client);
        client.emit(turnStarted("turn-2"));
        await settle();
        const start = client.transcript.length;

        const steerResult = await client.request(SESSION_STEERING_METHOD, {
            sessionId,
            prompt: [{type: "text", text: "also do this"}],
            _meta: {steering: {messageId: "client-steer-1"}},
        });
        expect(steerResult).toEqual({outcome: "injected"});
        expect(steerClientId.captured()).toBe("client-steer-1");
        // Nothing is shown until Codex records the message.
        expect(userMessageChunks(client.transcript.slice(start))).toEqual([]);

        client.emit(itemStarted(userMessageItem("client-steer-1", "also do this")));
        await settle();
        expect(userMessageChunks(client.transcript.slice(start))).toEqual([
            {sessionUpdate: "user_message_chunk", messageId: "client-steer-1", content: {type: "text", text: "also do this"}},
        ]);
    });

    it.each([undefined, 7, ""])('sends nothing when a steer lands without a client messageId (%j)', async (messageId) => {
        const client = await connectSession(1);
        closeClient = () => client.connection.close();
        await runPromptToCompletion(client);
        const steerClientId = captureSteerClientId(client);
        client.emit(turnStarted("turn-2"));
        await settle();
        const start = client.transcript.length;

        const steerResult = await client.request(SESSION_STEERING_METHOD, {
            sessionId,
            prompt: [{type: "text", text: "also do this"}],
            _meta: {steering: {messageId}},
        });
        expect(steerResult).toEqual({outcome: "injected"});

        client.emit(itemStarted(userMessageItem(steerClientId.captured(), "also do this")));
        await settle();
        expect(userMessageChunks(client.transcript.slice(start))).toEqual([]);
    });
});
