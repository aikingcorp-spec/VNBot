import { expect, it } from "vitest";
import { resolveInvitationOrigin } from "./share-web-origin.js";

const local = "http://127.0.0.1:34287";
const logicalHost = `h${"a".repeat(32)}`;

it.each([
  ["a personal computer without remote access keeps its local address", local, false, local],
  ["a computer with remote access on", local, true, `https://${logicalHost}.portal.example.test`],
  [
    "the owner's own domain, even with remote access on",
    "https://shop.test",
    true,
    "https://shop.test",
  ],
])("opens an invitation at %s", async (_, webOrigin, remoteEnabled, expected) => {
  const deps = {
    env: { webOrigin, remotePortalOrigin: "https://app.portal.example.test" },
    localDeviceId: "computer",
    remoteRegistry: {
      list: async () => ({
        portal: { devices: [{ deviceId: "computer", logicalHost, remoteEnabled }] },
      }),
    },
  } as unknown as Parameters<typeof resolveInvitationOrigin>[0];
  await expect(resolveInvitationOrigin(deps)).resolves.toBe(expected);
});
