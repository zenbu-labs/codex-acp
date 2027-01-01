import type {PlanEntry} from "@agentclientprotocol/sdk/unstable";
import type {ACPSessionConnection, UpdateSessionEvent} from "./ACPSessionConnection";
import {AIR_CONTENT_DELTA_KEY, withAirMeta} from "./AirExtension";
import {createAgentTextMessageChunk, createMessagePhaseMeta} from "./ContentChunks";
import {logger} from "./Logger";
import type {ClientCapabilities} from "./tool-calls/ClientCapabilities";

/**
 * `planId` of the structured (`update_plan` tool) plan. A session has at most one such plan and
 * every update replaces it, so a constant id is stable for the whole session.
 */
export const STRUCTURED_PLAN_ID = "codex-structured-plan";

/**
 * Reports the structured plan. A client with plan updates gets an `items` `plan_update`,
 * so all of its plans come as `plan_update`. Other clients get the legacy `plan` update.
 */
export function structuredPlanUpdate(entries: PlanEntry[], capabilities: ClientCapabilities): UpdateSessionEvent {
    if (capabilities.planUpdates) {
        return {sessionUpdate: "plan_update", plan: {type: "items", planId: STRUCTURED_PLAN_ID, entries}};
    }
    return {sessionUpdate: "plan", entries};
}

/**
 * Streams the Markdown plan that Codex writes in plan mode.
 *
 * - With the AIR `planContentDelta` capability, the first report of a plan is a `plan_update` with the whole text.
 *   Later reports carry only the appended text in `_meta.jetbrains.air.contentDelta`.
 * - Another client with plan updates gets `plan_update` snapshots.
 * - AIR without plan updates gets the plan as appended `agent_message_chunk` text.
 * - Another client without plan updates gets the whole plan as one `agent_message_chunk` when the plan completes.
 *
 * The completed plan item is authoritative. The stream sends only what the client does not have yet.
 */
export class CodexPlanStream {
    /** The text that Codex streamed for each plan item. */
    private readonly streamedText = new Map<string, string>();
    /** The text that the client has for each plan item. */
    private readonly reportedText = new Map<string, string>();
    private chain: Promise<void> = Promise.resolve();

    constructor(
        private readonly session: ACPSessionConnection,
        private readonly capabilities: ClientCapabilities,
    ) {}

    async delta(itemId: string, delta: string): Promise<UpdateSessionEvent | null> {
        if (delta.length === 0) return null;
        const text = (this.streamedText.get(itemId) ?? "") + delta;
        this.streamedText.set(itemId, text);
        if (!this.capabilities.planUpdates) {
            // A client that is not AIR gets the whole plan once, when the plan item completes.
            if (!this.capabilities.airClient) return null;
            this.reportedText.set(itemId, text);
            return planMessageChunk(delta, itemId, true);
        }
        await this.enqueue(itemId, text);
        return null;
    }

    /** Returns the text of the completed plan, or `null` when it is empty. */
    async completed(itemId: string, itemText: string): Promise<{text: string; update: UpdateSessionEvent | null} | null> {
        const text = itemText.length > 0 ? itemText : this.streamedText.get(itemId) ?? "";
        this.streamedText.delete(itemId);
        if (text.length === 0) return null;
        if (this.capabilities.planUpdates) {
            await this.enqueue(itemId, text);
            return {text, update: null};
        }
        return {text, update: this.remainingMessageText(itemId, text)};
    }

    flush(): Promise<void> {
        return this.chain;
    }

    clearTurn(): void {
        this.streamedText.clear();
        this.reportedText.clear();
    }

    async dispose(): Promise<void> {
        await this.flush();
        this.clearTurn();
    }

    private remainingMessageText(itemId: string, text: string): UpdateSessionEvent | null {
        const reported = this.reportedText.get(itemId) ?? "";
        this.reportedText.delete(itemId);
        if (reported.length === 0) return planMessageChunk(text, itemId, this.capabilities.airClient);
        if (text.startsWith(reported)) {
            const rest = text.slice(reported.length);
            return rest.length > 0 ? planMessageChunk(rest, itemId, this.capabilities.airClient) : null;
        }
        // A message chunk cannot be replaced, so the streamed text stays.
        logger.log("The completed plan differs from the streamed plan text", {itemId});
        return null;
    }

    private enqueue(itemId: string, text: string): Promise<void> {
        const send = async () => {
            const update = this.planUpdate(itemId, text);
            if (update === null) return;
            await this.session.update(update);
            this.reportedText.set(itemId, text);
        };
        const result = this.chain.then(send);
        this.chain = result.catch(() => {});
        return result;
    }

    private planUpdate(itemId: string, text: string): UpdateSessionEvent | null {
        const reported = this.reportedText.get(itemId);
        if (reported === text) return null;
        if (this.capabilities.air.planContentDelta && reported !== undefined && text.startsWith(reported)) {
            return {
                sessionUpdate: "plan_update",
                plan: {type: "markdown", planId: itemId, content: ""},
                _meta: withAirMeta(undefined, AIR_CONTENT_DELTA_KEY, text.slice(reported.length)),
            };
        }
        return {sessionUpdate: "plan_update", plan: {type: "markdown", planId: itemId, content: text}};
    }
}

function planMessageChunk(text: string, itemId: string, airClient: boolean): UpdateSessionEvent {
    return createAgentTextMessageChunk(text, itemId, createMessagePhaseMeta("final_answer", airClient));
}
