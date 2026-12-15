import type * as acpV2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type {SessionId} from "@agentclientprotocol/sdk/unstable";

export const TURN_STATE_METHOD = "_zenbu-labs/turn_state";

export type TurnStateNotification = {sessionId: SessionId} & acpV2.StateUpdate;
