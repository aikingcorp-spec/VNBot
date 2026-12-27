import type { SettingsSection } from "../../shell/shell-overlay-url";

export type Place = {
  id: string;
  label: string;
  aliases: string[];
  allowed: boolean;
  section?: SettingsSection;
  row?: string;
  selector?: string;
  tip?: string;
};

/** A line of its own names the place, as plain text that also reads well in clients without buttons. */
export function placeReply(text: string) {
  const line = /^VNBot[ \t]*→[ \t]*([^\r\n]{1,120})$/imu.exec(text);
  if (!line) return undefined;
  const rest = text.slice(0, line.index).trimEnd() + text.slice(line.index + line[0].length);
  return { lead: rest.trim(), topic: line[1]!.trim() };
}

// Everyday words that say nothing about the place, dropped from both sides.
const FILLER =
  /(?<= )(?:mot|con|cai|nua|vay|nhe|giup|minh|cua|ve|toi|anh|em|the|a|an|my|please)(?= )/gu;

function words(value: string) {
  const plain = value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  const kept = ` ${plain} `.replace(FILLER, "").replace(/ +/g, " ").trim();
  return kept || plain;
}

// Match before filtering access. A locked exact hit must not become a different, open setting.
export function matchPlaces(places: Place[], topic: string) {
  if (/[:/\\@?#=]/.test(topic.replace(/\?$/, ""))) return [];
  const query = words(topic);
  if (!query) return [];
  const tokens = new Set(query.split(" "));
  const ranked = places
    .map((place) => {
      let score = 0;
      for (const term of [place.label, ...place.aliases]) {
        const phrase = words(term);
        if (!phrase) continue;
        const parts = phrase.split(" ");
        if (query === phrase) score = 100;
        else if (parts.length > 1 && ` ${query} `.includes(` ${phrase} `)) {
          score = Math.max(score, Math.min(90, 60 + 4 * parts.length));
        } else {
          const hits = parts.filter((part) => tokens.has(part)).length;
          if (hits >= 2 && hits >= parts.length * 0.6 && hits >= tokens.size * 0.35)
            score = Math.max(score, (50 * hits) / Math.max(tokens.size, parts.length));
          else if (tokens.size === 1 && hits && query.length > 2) score = Math.max(score, 10);
        }
      }
      return { place, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const top = ranked[0]?.score ?? 0;
  const matches = ranked.filter(({ score }) => score >= top * 0.95).slice(0, 3);
  if (top === 10 && matches.length === 1) return [];
  return matches.map(({ place }) => place);
}

export function knownPlace(places: Place[], id: string) {
  return places.find((place) => place.allowed && place.id === id);
}

export function settingRow(body: HTMLElement, text: string) {
  return Array.from(body.querySelectorAll<HTMLElement>("[data-setting-label]"))
    .find(
      (element) => element.dataset.settingLabel === text || element.textContent?.trim() === text,
    )
    ?.closest<HTMLElement>('[data-slot="settings-row"],section');
}
