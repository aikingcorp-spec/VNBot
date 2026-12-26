import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown, LinkFaviconsContext, RemoteImagesContext } from "@rakazo/chat-ui/native";
import type { Bot, BotTemplateListing } from "@rakazo/contracts";
import { isBotTemplateChanged } from "@rakazo/contracts";
import { catalogSkillLabel, templateSkillChanges } from "@rakazo/core";
import { botTemplateCopy } from "@rakazo/i18n/bot-template-copy";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Alert, StyleSheet, Text, View } from "react-native";
import { BotTemplateAdds } from "../../components/bots/bot-template-adds";
import { BotTemplateIcon } from "../../components/bots/bot-template-icon";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { SettingsScreen } from "../../components/settings/settings-screen";
import { LoadFailure } from "../../components/ui/load-failure";
import { LoadingIndicator } from "../../components/ui/loading-indicator";
import { errorText } from "../../lib/api/user-error";
import {
  native,
  useMobileTokens,
  useResolvedAppearance,
  useThemedStyles,
} from "../../lib/native/native";
import { openExternalUrl } from "../../lib/platform/open-url";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import type { SearchInboxSession } from "../../lib/search/search-inbox";
import { addToSearchInbox, searchInboxSession } from "../../lib/search/search-inbox";
import { openFromSettingsSheet } from "../../lib/settings/settings-sheet";

/** One template: what it sends, what it adds, and the apps it works with. */
export default function BotTemplateScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const templates = useScreenQuery(rpcQuery("bots/templates"));
  const template = templates.data?.find((item) => item.id === id);

  return (
    <SettingsScreen contentContainerStyle={styles.content}>
      {template ? (
        <TemplateDetail template={template} onChanged={() => void templates.refetch()} />
      ) : templates.isPending ? (
        <LoadingIndicator accessibilityLabel={t`Loading…`} />
      ) : templates.isError ? (
        <LoadFailure
          message={errorText(templates.error, t`Could not load templates`)}
          onRetry={() => void templates.refetch()}
        />
      ) : (
        <Text style={styles.secondary}>{t`This template is no longer available.`}</Text>
      )}
    </SettingsScreen>
  );
}

function TemplateDetail({
  template,
  onChanged,
}: {
  template: BotTemplateListing;
  onChanged: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { t } = useLingui();
  const { name, summary, sample } = botTemplateCopy(template);
  const { botId } = template;
  const changes = template.previous && templateSkillChanges(template.previous, template);
  const askInstructions =
    template.instructionsChanged ?? template.previous?.instructions !== template.instructions;
  const copySkill = useSave({
    save: (skill: { botId: string; name: string }, send) => send("bots/copyOfficialSkill", skill),
    stale: [rpcQuery("bots/templates").queryKey],
    onFailed: (err) => Alert.alert(t`Chưa tạo được bản của tôi`, errorText(err, t`Thử lại`)),
  });

  function openBot(bot: Pick<Bot, "id" | "name">) {
    // The chat is not a settings page, so it opens on the root stack once the sheet closes.
    openFromSettingsSheet(router, {
      pathname: "/thread",
      params: { botId: bot.id, name: bot.name },
    });
  }

  const open = useSave({
    save: async (
      {
        existingId,
        update,
        instructions,
      }: {
        instructions?: "keep" | "replace";
        update?: boolean;
        existingId: string | null;
        askedIn: SearchInboxSession;
      },
      send,
    ) =>
      update && existingId
        ? send("bots/updateFromTemplate", {
            templateId: template.id,
            version: template.version,
            botId: existingId,
            instructions,
          })
        : existingId
          ? queryClient.fetchQuery({ ...rpcQuery("bots/get", { botId: existingId }), staleTime: 0 })
          : (
              await send("bots/createFromTemplate", {
                templateId: template.id,
                version: template.version,
                name,
              })
            ).bot,
    stale: [rpcQuery("bots/templates").queryKey, rpcQuery("bots/list").queryKey],
    onSaved: (bot, { askedIn }) => {
      // An answer that lands once the screen is covered doesn't open its bot from elsewhere.
      if (!navigation.isFocused()) return;
      addToSearchInbox({ kind: "bot", bot }, askedIn);
      openBot(bot);
    },
    onFailed: (cause, { existingId, update }) => {
      if (!navigation.isFocused()) return;
      if (existingId) {
        Alert.alert(t`Could not load bot`, errorText(cause, t`Try again.`));
        // The listed bot may have been deleted since the template opened.
        onChanged();
      } else if (isBotTemplateChanged(cause)) {
        Alert.alert(t`This template was just updated. Check it again.`);
        onChanged();
      } else if (update) Alert.alert(t`Không cập nhật được bot`, errorText(cause, t`Thử lại`));
      else if (existingId) Alert.alert(t`Could not load bot`, errorText(cause, t`Try again.`));
      else Alert.alert(t`Could not create the bot`, errorText(cause, t`Try again.`));
    },
  });

  return (
    <>
      <View style={styles.header}>
        <BotTemplateIcon id={template.id} size={56} />
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={styles.name}>
            {name}
          </Text>
          <Text style={styles.secondary}>{summary}</Text>
          {template.accessLabel && <Text style={styles.secondary}>{template.accessLabel}</Text>}
          {template.community ? (
            <Text style={styles.secondary}>{t`Shared on this server`}</Text>
          ) : null}
        </View>
      </View>
      {Boolean(template.setupKnowledge?.length) && (
        <SettingsGroup label={t`Kiến thức thiết lập`}>
          {template.setupKnowledge?.map((note) => (
            <SettingsRow key={note.title} title={note.title} detail={note.content} />
          ))}
        </SettingsGroup>
      )}
      {template.setup?.length ? (
        <SettingsGroup label={t`Thiết lập`}>
          {template.setup.map((step) => (
            <SettingsRow key={step} title={step} />
          ))}
        </SettingsGroup>
      ) : null}
      {template.firstTasks?.[0] && (
        <SettingsGroup label={t`Việc đầu tiên`}>
          <SettingsRow title={template.firstTasks[0]} />
        </SettingsGroup>
      )}
      {botId && template.officialSkills?.length ? (
        <SettingsGroup label={t`Năng lực chính thức`}>
          {template.officialSkills.map((s) => (
            <SettingsRow
              key={s.name}
              title={catalogSkillLabel(s.name)}
              detail={s.own ? t`Đang dùng bản của tôi` : t`Tạo bản của tôi`}
              onPress={
                s.own || open.pending || copySkill.pending
                  ? undefined
                  : () => copySkill.run({ botId, name: s.name })
              }
            />
          ))}
        </SettingsGroup>
      ) : null}
      {changes && (
        <SettingsGroup label={t`Có gì mới trong bản ${template.version}?`}>
          {template.releaseNote && <SettingsRow title={template.releaseNote} />}
          {changes.added.length > 0 && (
            <SettingsRow
              title={t`Kỹ năng mới`}
              detail={changes.added.map(catalogSkillLabel).join(", ")}
            />
          )}
          {changes.changed.length > 0 && (
            <SettingsRow
              title={t`Kỹ năng thay đổi`}
              detail={changes.changed.map(catalogSkillLabel).join(", ")}
            />
          )}
          {changes.removed.length > 0 && (
            <SettingsRow
              title={t`Kỹ năng đã bỏ`}
              detail={changes.removed.map(catalogSkillLabel).join(", ")}
            />
          )}
          {askInstructions && (
            <SettingsRow
              title={t`Lời dặn mẫu có thay đổi.`}
              detail={t`Xem khác biệt`}
              onPress={() =>
                Alert.alert(
                  t`Xem khác biệt`,
                  [
                    t`Lời dặn hiện tại`,
                    template.previous?.instructions,
                    t`Lời dặn mới`,
                    template.instructions,
                  ].join("\n\n"),
                )
              }
            />
          )}
        </SettingsGroup>
      )}
      {template.previous && botId && (
        <NativeActionButton
          label={t`Cập nhật`}
          busy={open.pending}
          disabled={copySkill.pending}
          onPress={() =>
            Alert.alert(t`Cập nhật Mẫu bot?`, template.releaseNote ?? template.summary, [
              { text: t`Để sau`, style: "cancel" },
              {
                text: askInstructions ? t`Giữ lời dặn của tôi` : t`Cập nhật`,
                onPress: () =>
                  open.run({
                    update: true,
                    instructions: "keep",
                    existingId: botId,
                    askedIn: searchInboxSession(),
                  }),
              },
              ...(askInstructions
                ? [
                    {
                      text: t`Dùng lời dặn mới`,
                      onPress: () =>
                        open.run({
                          update: true,
                          instructions: "replace",
                          existingId: botId,
                          askedIn: searchInboxSession(),
                        }),
                    },
                  ]
                : []),
            ])
          }
        />
      )}
      {!botId && template.locked ? (
        <NativeActionButton
          label={t`Xem gói`}
          onPress={() => void openExternalUrl("https://vnbot.run/pricing/")}
        />
      ) : (
        <NativeActionButton
          label={botId ? t`Open` : t`Create bot`}
          busy={open.pending}
          disabled={copySkill.pending}
          onPress={() => open.run({ existingId: botId, askedIn: searchInboxSession() })}
        />
      )}
      {sample ? (
        <View style={styles.sample}>
          <LinkFaviconsContext.Provider value={null}>
            <RemoteImagesContext.Provider value={false}>
              <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
                {sample}
              </ChatMarkdown>
            </RemoteImagesContext.Provider>
          </LinkFaviconsContext.Provider>
        </View>
      ) : null}
      <BotTemplateAdds name={name} template={template} />
    </>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { padding: 20, gap: 20 },
    header: { flexDirection: "row", alignItems: "center", gap: 14 },
    grow: { flex: 1, gap: 2, minWidth: 0 },
    name: { color: native.label, fontSize: 22, fontWeight: "600" },
    secondary: { color: native.secondaryLabel, fontSize: 15 },
    sample: {
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 16,
      borderCurve: "continuous",
      backgroundColor: native.groupedCell,
    },
  });
}
