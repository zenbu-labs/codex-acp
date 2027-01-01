import {beforeEach, describe, expect, it, vi} from "vitest";
import type {ServerNotification} from "../../app-server";
import {AgentMode} from "../../AgentMode";
import type {SessionState} from "../../CodexAcpServer";
import type {AcpClientConnection} from "../../ACPSessionConnection";
import {ClientCapabilities} from "../../tool-calls/ClientCapabilities";
import {
    createCodexMockTestFixture,
    createTestEventHandler,
    createTestSessionState,
    setupPromptAndSendNotifications,
    type CodexMockTestFixture,
} from "../acp-test-utils";

describe("CodexEventHandler - plan events", () => {
    let mockFixture: CodexMockTestFixture;
    const sessionId = "test-session-id";

    beforeEach(() => {
        mockFixture = createCodexMockTestFixture();
        vi.clearAllMocks();
    });

    const sessionState: SessionState = createTestSessionState({
        sessionId,
        currentModelId: "model-id[effort]",
        agentMode: AgentMode.DEFAULT_AGENT_MODE,
    });

    it("streams plan deltas as message text and keeps them when the completed plan differs", async () => {
        const notifications: ServerNotification[] = [
            {
                method: "item/started",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    startedAtMs: 0,
                    item: {
                        type: "plan",
                        id: "plan-1",
                        text: "",
                    },
                },
            },
            {
                method: "item/plan/delta",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    itemId: "plan-1",
                    delta: "### Implementation plan\n\n",
                },
            },
            {
                method: "item/plan/delta",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    itemId: "plan-1",
                    delta: "1. Add the event mapping.\n2. Verify it.",
                },
            },
            {
                method: "item/completed",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    completedAtMs: 0,
                    item: {
                        type: "plan",
                        id: "plan-1",
                        text: "Completed text should not duplicate the streamed plan.",
                    },
                },
            },
        ];

        await setupPromptAndSendNotifications(mockFixture, sessionId, sessionState, notifications);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/plan-deltas.json",
        );
    });

    it("sends nothing more when the completed plan is empty after streamed deltas", async () => {
        const notifications: ServerNotification[] = [
            {
                method: "item/plan/delta",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    itemId: "plan-2",
                    delta: "### Buffered plan\n\n",
                },
            },
            {
                method: "item/plan/delta",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    itemId: "plan-2",
                    delta: "1. Use the buffered fallback.",
                },
            },
            {
                method: "item/completed",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    completedAtMs: 0,
                    item: {
                        type: "plan",
                        id: "plan-2",
                        text: "",
                    },
                },
            },
        ];

        await setupPromptAndSendNotifications(mockFixture, sessionId, sessionState, notifications);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/plan-delta-fallback.json",
        );
    });

    it("emits the completed plan when no deltas streamed", async () => {
        const notifications: ServerNotification[] = [
            {
                method: "item/completed",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    completedAtMs: 0,
                    item: {
                        type: "plan",
                        id: "plan-2",
                        text: "### Fallback plan\n\n1. Use the completed item.",
                    },
                },
            },
        ];

        await setupPromptAndSendNotifications(mockFixture, sessionId, sessionState, notifications);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(
            "data/plan-completed-fallback.json",
        );
    });

    it.each([
        {name: "a legacy plan update without the plan capability", capabilities: undefined, snapshot: "plan-checklist-update.json"},
        {name: "an items plan_update with the plan capability", capabilities: {plan: {}}, snapshot: "plan-checklist-items-update.json"},
    ])("sends turn plan updates as $name", async ({capabilities, snapshot}) => {
        const notifications: ServerNotification[] = [
            {
                method: "turn/plan/updated",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    explanation: "Implement and verify the mapping.",
                    plan: [
                        {
                            step: "Add the event mapping",
                            status: "completed",
                        },
                        {
                            step: "Verify it in Zed",
                            status: "inProgress",
                        },
                    ],
                },
            },
        ];

        await setupPromptAndSendNotifications(mockFixture, sessionId, {
            ...sessionState,
            clientCapabilities: ClientCapabilities.from(capabilities),
        }, notifications);

        await expect(mockFixture.getAcpConnectionDump([])).toMatchFileSnapshot(`data/${snapshot}`);
    });

    it.each([
        {capabilities: undefined, update: {sessionUpdate: "plan", entries: []}},
        {
            capabilities: {plan: {}, _meta: {jetbrains: {air: {version: 1}}}},
            update: {sessionUpdate: "plan_update", plan: {type: "items", planId: "codex-structured-plan", entries: []}},
        },
    ])("reports a cleared v1 checklist as $update.sessionUpdate", async ({capabilities, update}) => {
        const notify = vi.fn(async (_method: unknown, _params: unknown) => {});
        const handler = createTestEventHandler({notify, request: vi.fn()} as unknown as AcpClientConnection, {
            ...sessionState, clientCapabilities: ClientCapabilities.from(capabilities),
        });
        await handler.handleNotification({
            method: "turn/plan/updated", params: {threadId: sessionId, turnId: "turn-1", explanation: null, plan: []},
        });
        const expected = [update, ...(capabilities?.plan ? [{sessionUpdate: "plan_removed", planId: "codex-structured-plan"}] : [])];
        expect(notify.mock.calls).toEqual(expected.map(update => ["session/update", {sessionId, update}]));
    });

    describe("plan update streaming", () => {
        function createHandler(notify = vi.fn(async (_method: unknown, _params: unknown) => {})) {
            const connection = {
                notify,
                request: vi.fn(),
            } as unknown as AcpClientConnection;
            const handler = createTestEventHandler(connection, {
                ...sessionState,
                clientCapabilities: ClientCapabilities.from({
                    plan: {},
                    _meta: {terminal_output_delta: true, jetbrains: {air: {version: 1}}},
                }),
            });
            const planUpdates = () => notify.mock.calls
                .map(call => call[1] as {update?: {sessionUpdate?: string, plan?: {planId: string, content: string}}})
                .filter(params => params.update?.sessionUpdate === "plan_update")
                .map(params => params.update!.plan!);
            return {handler, planUpdates};
        }

        function planDelta(itemId: string, delta: string): ServerNotification {
            return {
                method: "item/plan/delta",
                params: {threadId: sessionId, turnId: "turn-1", itemId, delta},
            };
        }

        function completedPlan(itemId: string, text: string): ServerNotification {
            return {
                method: "item/completed",
                params: {
                    threadId: sessionId,
                    turnId: "turn-1",
                    completedAtMs: 0,
                    item: {type: "plan", id: itemId, text},
                },
            };
        }

        function completedTurn(status: "completed" | "interrupted"): ServerNotification {
            return {
                method: "turn/completed",
                params: {
                    threadId: sessionId,
                    turn: {
                        id: "turn-1",
                        items: [],
                        rootTurnId: null,
                        itemsView: "notLoaded",
                        status,
                        error: null,
                        startedAt: null,
                        completedAt: null,
                        durationMs: null,
                    },
                },
            };
        }

        it("sends each snapshot before completion without waiting for a timer", async () => {
            vi.useFakeTimers();
            const {handler, planUpdates} = createHandler();
            try {
                await handler.handleNotification(planDelta("plan", "A"));
                expect(planUpdates()).toEqual([{type: "markdown", planId: "plan", content: "A"}]);
                await handler.handleNotification(planDelta("plan", "B"));
                expect(planUpdates().map(plan => plan.content)).toEqual(["A", "AB"]);
            } finally {
                vi.useRealTimers();
                await handler.dispose();
            }
        });

        it.each(["completed", "interrupted"] as const)("does not repeat the snapshot when the turn is %s", async status => {
            const {handler, planUpdates} = createHandler();
            await handler.handleNotification(planDelta("plan-boundary", "full pending plan"));

            await handler.handleNotification(completedTurn(status));

            expect(planUpdates()).toEqual([{type: "markdown", planId: "plan-boundary", content: "full pending plan"}]);
            expect(planUpdates()).toHaveLength(1);
            await handler.dispose();
        });

        it("does not duplicate an identical completed snapshot", async () => {
            const {handler, planUpdates} = createHandler();
            await handler.handleNotification(planDelta("plan-same", "same text"));

            await handler.handleNotification(completedPlan("plan-same", "same text"));

            expect(planUpdates()).toEqual([{type: "markdown", planId: "plan-same", content: "same text"}]);
            await handler.dispose();
        });

        it("serializes an in-flight snapshot before the completed snapshot", async () => {
            let releaseFirstSend!: () => void;
            let markFirstSendStarted!: () => void;
            const firstSendStarted = new Promise<void>(resolve => {
                markFirstSendStarted = resolve;
            });
            const firstSendReleased = new Promise<void>(resolve => {
                releaseFirstSend = resolve;
            });
            let firstSend = true;
            const notify = vi.fn(async (_method: unknown, _params: unknown) => {
                if (!firstSend) return;
                firstSend = false;
                markFirstSendStarted();
                await firstSendReleased;
            });
            const {handler, planUpdates} = createHandler(notify);
            const first = handler.handleNotification(planDelta("plan-race", "partial"));

            await firstSendStarted;
            const completion = handler.handleNotification(completedPlan("plan-race", "partial and final"));
            releaseFirstSend();
            await Promise.all([first, completion]);

            expect(planUpdates().map(plan => plan.content)).toEqual(["partial", "partial and final"]);
            await handler.dispose();
        });

        it("does not repeat the snapshot when disposed", async () => {
            const {handler, planUpdates} = createHandler();
            await handler.handleNotification(planDelta("plan-dispose", "last session snapshot"));

            await handler.dispose();

            expect(planUpdates()).toEqual([
                {type: "markdown", planId: "plan-dispose", content: "last session snapshot"},
            ]);
        });

        it("keeps independently streamed plans separate", async () => {
            const {handler, planUpdates} = createHandler();
            await handler.handleNotification(planDelta("plan-a", "A1"));
            await handler.handleNotification(planDelta("plan-b", "B1"));
            await handler.handleNotification(planDelta("plan-a", "A2"));
            await handler.handleNotification(planDelta("plan-b", "B2"));

            await handler.handleNotification(completedTurn("completed"));

            expect(planUpdates()).toEqual([
                {type: "markdown", planId: "plan-a", content: "A1"},
                {type: "markdown", planId: "plan-b", content: "B1"},
                {type: "markdown", planId: "plan-a", content: "A1A2"},
                {type: "markdown", planId: "plan-b", content: "B1B2"},
            ]);
            await handler.dispose();
        });
    });
});
