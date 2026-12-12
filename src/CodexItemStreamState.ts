import {FileCitationStream} from "./CodexFileCitations";
import {CommandReporter} from "./tool-calls/reporters/CommandReporter";
import {FuzzySearchReporter} from "./tool-calls/reporters/FuzzySearchReporter";
import {GuardianReporter} from "./tool-calls/reporters/GuardianReporter";

export class ReasoningStreams {
    readonly streamed = new Set<string>();
    readonly turns = new Map<string, string>();
}

/** Mutable state used while rendering streamed items. */
export class CodexItemStreamState {
    constructor(readonly reasoning = new ReasoningStreams()) {}

    readonly commands = new CommandReporter();
    readonly fuzzySearches = new FuzzySearchReporter();
    readonly guardianReviews = new GuardianReporter();
    readonly activeImageGenerationItems = new Set<string>();
    readonly emittedImageViewItems = new Set<string>();
    readonly agentMessagePhases = new Map<string, string | null>();
    readonly agentMessageCitations = new Map<string, FileCitationStream>();
}
