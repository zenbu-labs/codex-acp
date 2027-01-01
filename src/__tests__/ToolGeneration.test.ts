import {expect, it} from "vitest";
import {toolGeneration} from "../ToolGeneration";

const turn = {name: "turn", "thread.id": "thread", "turn.id": "turn"};
const event = {
    target: "codex_core::stream_events_utils", level: "DEBUG", spans: [turn, {name: "stream"}],
    fields: {message: "Output item", item_type: "custom_tool_call"},
};

it.each(["custom_tool_call", "function_call"])("recognizes %s without forwarding its payload", item_type => {
    expect(toolGeneration(JSON.stringify({...event, fields: {...event.fields, item_type}})))
        .toEqual({sessionId: "thread", turnId: "turn"});
});

it("ignores missing context, unrelated diagnostics and malformed lines", () => {
    for (const change of [{spans: []}, {spans: [{...turn, "turn.id": null}]}, {target: "other"},
        {fields: {...event.fields, item_type: "message"}}, {fields: {...event.fields, item_type: "reasoning"}}]) {
        expect(toolGeneration(JSON.stringify({...event, ...change}))).toBeNull();
    }
    expect(toolGeneration("Output item {")).toBeNull();
});
