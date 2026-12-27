import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { chatTarget } from "./thread-send.js";

export const nextMessages = z.array(z.string().min(1).max(45)).max(3);
const reply = z.object({ threadId: Id, messageId: Id });
export const chatSuggestionsRpc = {
  chatSuggestions: {
    get: oc.input(chatTarget.safeExtend(reply.shape)).output(nextMessages),
    feedback: oc
      .input(reply.extend({ used: z.boolean() }))
      .output(z.object({ disabled: z.boolean() })),
  },
};
