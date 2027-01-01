export function toolGeneration(line: string): {sessionId: string; turnId: string} | null {
    if (!line.includes("Output item")) return null;
    try {
        const event = JSON.parse(line);
        if (event?.target !== "codex_core::stream_events_utils" || event.level !== "DEBUG"
            || event.fields?.message !== "Output item"
            || !["custom_tool_call", "function_call"].includes(event.fields.item_type)) return null;
        const turn = event.spans?.findLast((span: {name?: string}) => span?.name === "turn") ?? event.span;
        if (turn?.name !== "turn") return null;
        const sessionId = turn["thread.id"];
        const turnId = turn["turn.id"];
        return typeof sessionId === "string" && sessionId && typeof turnId === "string" && turnId
            ? {sessionId, turnId} : null;
    } catch {
        return null;
    }
}
