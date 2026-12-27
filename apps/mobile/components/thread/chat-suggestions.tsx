import { useLingui } from "@lingui/react/macro";
import { useChatSuggestions } from "@rakazo/chat-ui/hooks";
import type { LiveThreadSnapshot } from "@rakazo/core";
import type { RefObject } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";
import {
  requestChatSuggestions,
  sendChatSuggestionFeedback,
} from "../../lib/thread/chat-suggestions";
import type { ThreadComposerHandle } from "../composer/thread-composer";

export function ThreadChatSuggestions({
  enabled,
  paused,
  foreground,
  snapshot,
  meId,
  composer,
  onDisabled,
}: {
  enabled: boolean;
  paused: boolean;
  foreground: boolean;
  snapshot: LiveThreadSnapshot | null;
  meId: string;
  composer: RefObject<ThreadComposerHandle | null>;
  onDisabled: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const { suggestions, choose } = useChatSuggestions({
    enabled,
    paused,
    foreground,
    snapshot,
    meId,
    canRequest: () => Boolean(composer.current && !composer.current.snapshot().promptText),
    get: requestChatSuggestions,
    feedback: sendChatSuggestionFeedback,
    onDisabled,
  });
  if (!suggestions) return null;
  return (
    <View accessibilityLabel={t`Suggested next messages`} style={styles.row}>
      {suggestions.map((suggestion) => (
        <Pressable
          key={suggestion}
          accessibilityRole="button"
          style={[styles.chip, { backgroundColor: tokens.background, borderColor: tokens.border }]}
          onPress={() => {
            const field = composer.current;
            if (!field || field.snapshot().promptText) return;
            field.addReply(suggestion);
            field.focus();
            choose();
          }}
        >
          <Text style={{ color: tokens.foreground }}>{suggestion}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  chip: {
    minHeight: 44,
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 6,
    maxWidth: "100%",
  },
});
