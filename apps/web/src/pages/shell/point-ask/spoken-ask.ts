/** The latest question spoken in Point and Ask, whose reply is read aloud like in a call. */
let ask: { nonce: string; runId?: string } | null = null;

export const spokenAsk = {
  start(nonce: string) {
    ask = { nonce };
  },
  sent(nonce: string, runId: string) {
    if (ask?.nonce === nonce) ask.runId = runId;
  },
  clear() {
    ask = null;
  },
  /** "maybe" until the send names its run: the reply can arrive before the send's answer. */
  answeredBy(runId: string | undefined, sending: boolean): boolean | "maybe" {
    if (!ask) return false;
    if (ask.runId) return ask.runId === runId;
    return sending && "maybe";
  },
};
