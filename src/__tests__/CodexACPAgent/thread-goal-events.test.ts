import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SessionState } from "../../CodexAcpServer";
import type { ServerNotification } from "../../app-server";
import { AgentMode } from "../../AgentMode";
import {
    createCodexMockTestFixture,
    createTestSessionState,
    setupPromptAndSendNotifications,
    type CodexMockTestFixture,
} from "../acp-test-utils";

describe("CodexEventHandler - thread goal events", () => {
    let mockFixture: CodexMockTestFixture;
    const sessionId = "test-session-id";

    beforeEach(() => {
        mockFixture = createCodexMockTestFixture();
        vi.clearAllMocks();
    });

    it("should send thread goal updates as session metadata", async () => {
        const goalUpdatedNotification: ServerNotification = {
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: "turn-1",
                goal: {
                    threadId: sessionId,
                    objective: "Ship the goal update",
                    status: "active",
                    tokenBudget: null,
                    tokensUsed: 42,
                    timeUsedSeconds: 12,
                    createdAt: 1710000000,
                    updatedAt: 1710000012,
                },
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [goalUpdatedNotification]);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/thread-goal-updated.json"
        );
    });

    it("should trim multiline thread goal objectives in session metadata", async () => {
        const goalUpdatedNotification: ServerNotification = {
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: null,
                goal: {
                    threadId: sessionId,
                    objective: "  First task\nSecond task\n  ",
                    status: "budgetLimited",
                    tokenBudget: 1000,
                    tokensUsed: 1000,
                    timeUsedSeconds: 30,
                    createdAt: 1710000000,
                    updatedAt: 1710000030,
                },
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [goalUpdatedNotification]);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/thread-goal-updated-multiline.json"
        );
    });

    it("should send thread goal cleared as session metadata", async () => {
        const goalClearedNotification: ServerNotification = {
            method: "thread/goal/cleared",
            params: {
                threadId: sessionId,
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [goalClearedNotification]);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/thread-goal-cleared.json"
        );
    });

    it("should suppress an identical thread goal update", async () => {
        const goalUpdatedNotification: ServerNotification = {
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: "turn-1",
                goal: {
                    threadId: sessionId,
                    objective: "Ship the goal update",
                    status: "active",
                    tokenBudget: null,
                    tokensUsed: 42,
                    timeUsedSeconds: 12,
                    createdAt: 1710000000,
                    updatedAt: 1710000012,
                },
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [
            goalUpdatedNotification,
            goalUpdatedNotification,
        ]);

        const events = mockFixture.getAcpConnectionEvents([]);
        expect(events).toHaveLength(1);
        expect(events[0]!.args[0].update).toEqual({
            sessionUpdate: "session_info_update",
            _meta: {jetbrains: {air: {version: 1,
                goal: {
                    objective: "Ship the goal update",
                    status: "active",
                    tokenBudget: null,
                    tokensUsed: 42,
                    timeUsedSeconds: 12,
                    createdAt: 1710000000000,
                    updatedAt: 1710000012000,
                    controlMethod: "_session/goal",
                },
            }}},
        });
    });

    it("should publish each usage update of an active goal", async () => {
        const goal = {
            threadId: sessionId,
            objective: "Ship the goal update",
            status: "active" as const,
            tokenBudget: null,
            tokensUsed: 0,
            timeUsedSeconds: 0,
            createdAt: 1710000000,
            updatedAt: 1710000000,
        };
        const usage = (tokensUsed: number, timeUsedSeconds: number): ServerNotification => ({
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: "turn-1",
                goal: {...goal, tokensUsed, timeUsedSeconds, updatedAt: goal.createdAt + timeUsedSeconds},
            },
        });

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [
            usage(0, 0),
            usage(1200, 7),
            usage(2400, 31),
        ]);

        const snapshots = mockFixture.getAcpConnectionEvents([]).map(event => event.args[0].update._meta?.jetbrains?.air?.goal);
        expect(snapshots.map(snapshot => [snapshot?.tokensUsed, snapshot?.timeUsedSeconds, snapshot?.updatedAt])).toEqual([
            [0, 0, 1710000000000],
            [1200, 7, 1710000007000],
            [2400, 31, 1710000031000],
        ]);
    });

    it("should publish a replacement goal with the same contents and a different creation time", async () => {
        const firstGoal: ServerNotification = {
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: null,
                goal: {
                    threadId: sessionId,
                    objective: "Ship the goal update",
                    status: "active",
                    tokenBudget: null,
                    tokensUsed: 0,
                    timeUsedSeconds: 0,
                    createdAt: 1710000000,
                    updatedAt: 1710000000,
                },
            },
        };
        const replacementGoal: ServerNotification = {
            ...firstGoal,
            params: {
                ...firstGoal.params,
                goal: {
                    ...firstGoal.params.goal,
                    createdAt: 1710000100,
                    updatedAt: 1710000100,
                },
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [firstGoal, replacementGoal]);

        const events = mockFixture.getAcpConnectionEvents([]);
        expect(events).toHaveLength(2);
        expect(events.map(event => event.args[0].update._meta?.jetbrains?.air?.goal?.createdAt)).toEqual([
            1710000000000,
            1710000100000,
        ]);
    });

    it("should not append completed goal updates to preceding agent text", async () => {
        const goalCompletedNotification: ServerNotification = {
            method: "thread/goal/updated",
            params: {
                threadId: sessionId,
                turnId: "turn-1",
                goal: {
                    threadId: sessionId,
                    objective: "tell me a joke",
                    status: "complete",
                    tokenBudget: null,
                    tokensUsed: 42,
                    timeUsedSeconds: 12,
                    createdAt: 1710000000,
                    updatedAt: 1710000012,
                },
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [
            {
                method: "item/agentMessage/delta",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    itemId: "message-1",
                    delta: "Because they kept losing interest in `any`.",
                },
            },
            goalCompletedNotification,
        ]);

        const events = mockFixture.getAcpConnectionEvents([]);
        expect(events).toHaveLength(2);
        expect(events[0]!.args[0].update).toEqual({
            sessionUpdate: "agent_message_chunk",
            messageId: "message-1",
            content: {
                type: "text",
                text: "Because they kept losing interest in `any`.",
            },
        });
        expect(events[1]!.args[0].update).toEqual({
            sessionUpdate: "session_info_update",
            _meta: {jetbrains: {air: {version: 1,
                goal: {
                    objective: "tell me a joke",
                    status: "complete",
                    tokenBudget: null,
                    tokensUsed: 42,
                    timeUsedSeconds: 12,
                    createdAt: 1710000000000,
                    updatedAt: 1710000012000,
                    controlMethod: "_session/goal",
                },
            }}},
        });
    });

    it("should suppress duplicate thread goal cleared notifications", async () => {
        const goalClearedNotification: ServerNotification = {
            method: "thread/goal/cleared",
            params: {
                threadId: sessionId,
            },
        };

        await setupPromptAndSendNotifications(mockFixture, sessionId, createSessionState(), [
            goalClearedNotification,
            goalClearedNotification,
        ]);

        const events = mockFixture.getAcpConnectionEvents([]);
        expect(events).toHaveLength(1);
        expect(events[0]!.args[0].update).toEqual({
            sessionUpdate: "session_info_update",
            _meta: {jetbrains: {air: {version: 1,
                goal: null,
            }}},
        });
    });

    function createSessionState(): SessionState {
        return createTestSessionState({
            sessionId,
            currentModelId: "model-id[effort]",
            agentMode: AgentMode.DEFAULT_AGENT_MODE,
        });
    }
});
