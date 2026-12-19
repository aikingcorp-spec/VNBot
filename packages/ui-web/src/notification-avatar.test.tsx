import { notificationAvatarSource, VNBOT_SHAPES, vnbotShape } from "@rakazo/core";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { BotAvatar } from "./bot-avatar.js";

type Attributes = Record<string, string>;

function tags(svg: string, name: string): Attributes[] {
  return Array.from(svg.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g")), (tag) =>
    Object.fromEntries(
      Array.from(tag[1]!.matchAll(/([\w:-]+)="([^"]*)"/g), (attribute) => [
        attribute[1]!,
        attribute[2]!,
      ]),
    ),
  );
}

function portraitSvg(source: string): string {
  return decodeURIComponent(source.slice(source.indexOf(",") + 1));
}

it.each<
  [string, { color: string; avatarSet?: "vnbot" | "rakazo" | "organic" | "graphic"; shape: string }]
>([
  ["organic", { color: "#14b8a6", shape: vnbotShape("agent-1") }],
  ["studio", { color: "#14b8a6::shape_3", shape: "ran" }],
  ["classic", { color: "#14b8a6::shape_3", avatarSet: "organic", shape: "ran" }],
  [
    "illustrated",
    { color: "#14b8a6::wear_mail.none.sailor", avatarSet: "graphic", shape: vnbotShape("agent-1") },
  ],
  ["vnbot shape", { color: "#14b8a6::shape_1", avatarSet: "vnbot", shape: "chung" }],
  ["legacy plain", { color: "#14b8a6", avatarSet: "rakazo", shape: vnbotShape("agent-1") }],
])("draws the %s notification from the same VNBot artwork as chat", (_, avatar) => {
  const bot = { id: "agent-1", color: avatar.color, avatarSet: avatar.avatarSet };
  const source = notificationAvatarSource(bot);
  const portrait = portraitSvg(source);
  const chat = renderToString(
    <BotAvatar color={bot.color} identity={bot.id} avatarSet={bot.avatarSet} />,
  );
  expect(VNBOT_SHAPES).toContain(avatar.shape);
  expect(chat).toContain(`data-vnbot-shape="${avatar.shape}"`);
  expect(chat).toContain("--body:#14b8a6");
  expect(portrait).toContain('fill="#14b8a6"');
  expect(portrait).not.toContain("var(--body");
  const [svg] = tags(portrait, "svg");
  expect(tags(chat, "svg")).toContainEqual(expect.objectContaining({ viewBox: svg!.viewBox }));
  const portraitPaths = tags(portrait, "path").map((path) => path.d);
  expect(portraitPaths.length).toBeGreaterThan(0);
  expect(tags(chat, "path").map((path) => path.d)).toEqual(expect.arrayContaining(portraitPaths));
  for (const eye of tags(portrait, "use")) {
    expect(tags(chat, "use")).toContainEqual(
      expect.objectContaining({ x: eye.x, y: eye.y, width: eye.width, height: eye.height }),
    );
  }
});

it("keeps an uploaded photo as the notification and the chat avatar", () => {
  const photo = "data:image/png;base64,YQ==";
  for (const avatarSet of ["vnbot", "rakazo"] as const) {
    expect(notificationAvatarSource({ id: "agent-1", color: photo, avatarSet })).toBe(photo);
    const chat = renderToString(
      <BotAvatar color={photo} identity="agent-1" avatarSet={avatarSet} />,
    );
    expect(chat).toContain(`src="${photo}"`);
    expect(chat).not.toContain("data-vnbot-avatar");
  }
});
