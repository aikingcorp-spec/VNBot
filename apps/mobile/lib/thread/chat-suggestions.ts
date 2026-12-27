import type { RpcInput } from "@rakazo/contracts";
import { rpc } from "../api/api";

export function requestChatSuggestions(
  input: RpcInput<"chatSuggestions/get">,
  signal: AbortSignal,
) {
  return rpc("chatSuggestions/get", input, { signal });
}

export function sendChatSuggestionFeedback(input: RpcInput<"chatSuggestions/feedback">) {
  return rpc("chatSuggestions/feedback", input);
}
