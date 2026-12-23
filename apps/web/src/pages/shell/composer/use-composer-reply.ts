import { useLingui } from "@lingui/react/macro";
import type { ThreadMessage } from "@rakazo/contracts";
import { MAX_REPLY_QUOTES } from "@rakazo/contracts";
import { useCallback, useRef, useState } from "react";

/** A passage picked to quote in the next reply, with the comment written on it. */
export type ArmedQuote = { message: ThreadMessage; text: string; comment?: string };
export const NO_QUOTES: readonly ArmedQuote[] = [];

export function useComposerReply(setSendError: (message: string) => void) {
  const { t } = useLingui();
  const [replyTarget, setReplyTarget] = useState<ThreadMessage | null>(null);
  const [replyQuotes, setReplyQuotes] = useState<readonly ArmedQuote[]>(NO_QUOTES);
  // Keep the armed reply even when its parent leaves the loaded page: the
  // server resolves a paged-out target and degrades a deleted one to a plain
  // reply instead of failing the send.
  const activeReplyTarget = replyTarget;
  const activeReplyQuotes = replyTarget ? replyQuotes : NO_QUOTES;
  // The armed reply as one value: any pick or comment since is a newer reply.
  const armedReply = useRef({ target: activeReplyTarget, quotes: activeReplyQuotes });
  armedReply.current = { target: activeReplyTarget, quotes: activeReplyQuotes };
  /** Arms these quotes; the first one's message is the reply target. */
  const armQuotes = useCallback((quotes: readonly ArmedQuote[]) => {
    setReplyTarget(quotes[0]?.message ?? null);
    setReplyQuotes(quotes.length ? quotes : NO_QUOTES);
  }, []);
  const clearReply = useCallback(() => armQuotes(NO_QUOTES), [armQuotes]);
  /** A reply to a whole message quotes nothing, so it takes the place of any quotes. */
  const replyToMessage = useCallback((message: ThreadMessage) => {
    setReplyTarget(message);
    setReplyQuotes(NO_QUOTES);
  }, []);
  const addQuote = useCallback(
    (message: ThreadMessage, text: string) => {
      // Quotes armed in another chat cannot travel with this one.
      const quotes = armedReply.current.quotes.filter(
        (quote) => quote.message.threadId === message.threadId,
      );
      if (quotes.some((quote) => quote.message.id === message.id && quote.text === text)) return;
      if (quotes.length >= MAX_REPLY_QUOTES) {
        setSendError(t`A reply can quote up to ${MAX_REPLY_QUOTES} passages.`);
        return;
      }
      armQuotes([...quotes, { message, text }]);
    },
    [armQuotes, setSendError, t],
  );
  const removeQuote = useCallback(
    (index: number) => armQuotes(armedReply.current.quotes.filter((_, place) => place !== index)),
    [armQuotes],
  );
  const setQuoteComment = useCallback(
    (index: number, comment: string) =>
      armQuotes(
        armedReply.current.quotes.map((quote, place) =>
          place === index
            ? { message: quote.message, text: quote.text, comment: comment || undefined }
            : quote,
        ),
      ),
    [armQuotes],
  );
  /** Clears the reply a send carried; quotes picked or edited while it was in flight stay armed. */
  const clearSentReply = useCallback(
    (sent: ThreadMessage | null, sentQuotes: readonly ArmedQuote[]) => {
      const armed = armedReply.current;
      if (!sentQuotes.length) {
        if (armed.target === sent && !armed.quotes.length) clearReply();
        return;
      }
      const kept = armed.quotes.filter((quote) => !sentQuotes.includes(quote));
      if (kept.length !== armed.quotes.length) armQuotes(kept);
    },
    [armQuotes, clearReply],
  );
  return {
    activeReplyTarget,
    activeReplyQuotes,
    armedReply,
    replyToMessage,
    addQuote,
    removeQuote,
    setQuoteComment,
    clearReply,
    clearSentReply,
  };
}
