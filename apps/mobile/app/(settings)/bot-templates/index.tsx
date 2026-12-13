import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { BotTemplateIcon } from "../../../components/bots/bot-template-icon";
import { NativeSegmentedControl } from "../../../components/native/native-segmented-control";
import {
  SettingsFooter,
  SettingsGroup,
  SettingsRow,
} from "../../../components/settings/settings-group";
import { SettingsScreen } from "../../../components/settings/settings-screen";
import { LoadFailure } from "../../../components/ui/load-failure";
import { LoadingIndicator } from "../../../components/ui/loading-indicator";
import { useSpaceChanges } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { botTemplateCopy } from "../../../lib/bots/bot-template-copy";
import { useThemedStyles } from "../../../lib/native/native";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";

/** Ready-made bots; each one's page shows an example of what it sends. */
export default function BotTemplatesScreen() {
  const [tab, setTab] = useState<"discover" | "mine" | "updates">("discover");
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const templates = useScreenQuery(rpcQuery("bots/templates"));
  const { refetch } = templates;
  useSpaceChanges("botTemplates", refetch, true);
  const open = (id: string) => router.push({ pathname: "/bot-template", params: { id } });
  const all = templates.data ?? [];
  const updates = all.filter((template) => template.previous);
  const list =
    tab === "mine" ? all.filter((template) => template.botId) : tab === "updates" ? updates : all;
  const groups = [
    { key: "built-in", label: undefined, templates: list.filter((item) => !item.community) },
    {
      key: "shared",
      label: t`Shared on this server`,
      templates: list.filter((item) => item.community),
    },
  ];

  return (
    <SettingsScreen contentContainerStyle={styles.content}>
      {templates.error && !templates.data ? (
        <LoadFailure
          message={errorText(templates.error, t`Could not load templates`)}
          onRetry={() => void refetch()}
        />
      ) : null}
      {templates.isPending ? <LoadingIndicator accessibilityLabel={t`Loading…`} /> : null}
      {templates.data && (
        <NativeSegmentedControl<typeof tab>
          accessibilityLabel={t`Kho bot`}
          value={tab}
          onChange={setTab}
          options={[
            { value: "discover", label: t`Khám phá` },
            { value: "mine", label: t`Của tôi` },
            { value: "updates", label: `${t`Có bản mới`} (${updates.length})` },
          ]}
        />
      )}
      {templates.data && !list.length && (
        <SettingsFooter>
          {tab === "updates"
            ? t`Chưa có bản mới.`
            : tab === "mine"
              ? t`Bạn chưa thêm Mẫu bot nào.`
              : t`Chưa có Mẫu bot nào.`}
        </SettingsFooter>
      )}
      {groups.map((group) =>
        group.templates.length ? (
          <SettingsGroup key={group.key} label={group.label}>
            {group.templates.map((template) => {
              const { name, summary } = botTemplateCopy(template);
              return (
                <SettingsRow
                  key={template.id}
                  testID="bot-template-row"
                  accessibilityRole="button"
                  title={name}
                  detail={
                    tab === "mine" && template.installedVersion
                      ? `${t`Bản`} ${template.installedVersion}`
                      : summary
                  }
                  leading={<BotTemplateIcon id={template.id} />}
                  chevron="right"
                  onPress={() => open(template.id)}
                />
              );
            })}
          </SettingsGroup>
        ) : null,
      )}
    </SettingsScreen>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { padding: 16, gap: 14 },
  });
}
