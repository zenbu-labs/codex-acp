import type * as acp from "@agentclientprotocol/sdk/unstable";

export type SteerLandingResult = {kind: "inserted"} | {kind: "ended"; cancelled: boolean};

/** Tracks insertion independently of the turn/steer response. */
export class SteerLanding {
    readonly result: Promise<SteerLandingResult>;
    hasLanded = false;
    private resolve: (result: SteerLandingResult) => void = () => {};

    // fixme: placeholder copy
    /** `clientMessageId` is the id a v1 client gave the steer; the landed message is sent to it under that id. */
    constructor(readonly sessionId: string, readonly turnId: string, readonly prompt: acp.ContentBlock[], readonly clientMessageId?: string) {
        this.result = new Promise(resolve => { this.resolve = resolve; });
    }

    inserted(): void {
        this.hasLanded = true;
        this.resolve({kind: "inserted"});
    }
    ended(cancelled: boolean): void { this.resolve({kind: "ended", cancelled}); }
}
