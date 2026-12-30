// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import * as z from "zod";
import type { Send } from "./protocol.js";
import { ChannelFailure } from "./protocol.js";

const object = z.record(z.string(), z.unknown());
export function fields(value: unknown): Record<string, unknown> {
  return object.safeParse(value).data ?? {};
}
export function str(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}
export function timestamp(value: unknown) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? (n < 1e11 ? n * 1000 : n) : undefined;
}
export function media(value: unknown, photo = false) {
  const item = fields(value);
  const url = str(item.url ?? item.href ?? item.file_url ?? item.photo_url ?? value);
  if (!url.startsWith("https://") || !URL.canParse(url)) return [];
  return [
    {
      url,
      name: str(item.name ?? item.file_name ?? item.title) || (photo ? "photo.jpg" : "file"),
      mimeType:
        str(item.mime_type ?? item.mimeType) || (photo ? "image/jpeg" : "application/octet-stream"),
    },
  ];
}
export function upload(attachment: NonNullable<Send["attachment"]>, max: number, field: string) {
  const bytes = Buffer.from(attachment.data, "base64");
  if (!bytes.byteLength || bytes.byteLength > max)
    throw new ChannelFailure("unsupported_attachment");
  const body = new FormData();
  body.append(field, new Blob([bytes], { type: attachment.mimeType }), attachment.name);
  return body;
}
export async function responseFields(res: Response, refused: readonly number[] = [401, 403]) {
  if (res.status === 429) {
    let body: Record<string, unknown>;
    try {
      body = fields(await res.json());
    } catch {
      throw new ChannelFailure("rate_limited");
    }
    throw new ChannelFailure(
      /quota|hạn mức/i.test(str(body.description)) ? "quota_exceeded" : "rate_limited",
    );
  }
  if (refused.includes(res.status))
    throw new ChannelFailure("invalid_credentials", `HTTP ${res.status}`);
  if ([413, 424, 431, 432, 433].includes(res.status))
    throw new ChannelFailure("unsupported_attachment");
  const body = fields(await res.json());
  if (!res.ok && !body.error && !body.error_code)
    throw new ChannelFailure("unavailable", `HTTP ${res.status}`);
  return body;
}
