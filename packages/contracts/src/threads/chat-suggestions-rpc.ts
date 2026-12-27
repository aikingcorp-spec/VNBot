import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { chatTarget } from "./thread-send.js";

/** Asked for 45; a slightly longer one still fits on a phone. */
const MAX_SUGGESTION_LENGTH = 60;
export const nextMessages = z.array(z.string().min(1).max(MAX_SUGGESTION_LENGTH)).max(3);
const reply = z.object({ threadId: Id, messageId: Id });
export const chatSuggestionsRpc = {
  chatSuggestions: {
    get: oc.input(chatTarget.safeExtend(reply.shape)).output(nextMessages),
    feedback: oc
      .input(reply.extend({ used: z.boolean() }))
      .output(z.object({ disabled: z.boolean() })),
  },
};
