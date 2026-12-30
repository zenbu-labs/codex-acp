import type {SessionId} from "@agentclientprotocol/sdk/unstable";

export const ASYNC_TASK_STOP_METHOD = "_session/async_task/stop";

export type AsyncTaskStopRequest = {
    sessionId: SessionId;
    asyncTaskId: string;
};

export type AsyncTaskStopResponse = {
    stopped: boolean;
};

export type AsyncTaskStopExtRequest = {
    method: typeof ASYNC_TASK_STOP_METHOD;
    params: AsyncTaskStopRequest;
};

export const ASYNC_TASK_BACKGROUND_METHOD = "_session/async_task/background";

/** Announced as `_meta.asyncTasks` of the `initialize` response. */
export const ASYNC_TASK_BACKGROUND_CAPABILITY = {background: true} as const;

export type AsyncTaskBackgroundRequest = {
    sessionId: SessionId;
    toolCallId: string;
};

export type AsyncTaskBackgroundResponse = {
    backgrounded: boolean;
};

export type AsyncTaskBackgroundExtRequest = {
    method: typeof ASYNC_TASK_BACKGROUND_METHOD;
    params: AsyncTaskBackgroundRequest;
};

/** Marks the note as input that no user wrote, so history replay leaves it out. */
export const BACKGROUNDED_COMMAND_MESSAGE_ID_PREFIX = "codex-acp-backgrounded-command:";

/** Tells the model what the user did: Codex has no request that ends its wait on a command. */
export function backgroundedCommandNote(command: string): string {
    return [
        "<system_message>",
        `The user moved this command to the background: ${command}`,
        "It is still running. Stop waiting for it and do not poll it.",
        "Continue with work that does not need its result. If there is none, tell the user that it is still running and end your turn.",
        "</system_message>",
    ].join("\n");
}
