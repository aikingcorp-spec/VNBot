import { abortableDelay } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { ClipboardItem, clipboard } from "electron";

/**
 * Holds a text on the clipboard until the returned function puts back what was there. Leaves the
 * clipboard alone and returns nothing when what is there cannot be kept.
 */
export async function clipText(text: string): Promise<(() => Promise<void>) | undefined> {
  // Read in full first: an item only fetches its contents when asked, which would be too late.
  const before = await bestEffort(
    "live-drive.clipboard.read",
    clipboard
      .read()
      .then((items) =>
        Promise.all(
          items.map(
            async (item) =>
              new ClipboardItem(
                Object.fromEntries(
                  await Promise.all(
                    item.types.map(async (type) => [type, await item.getType(type)] as const),
                  ),
                ),
              ),
          ),
        ),
      ),
  );
  if (!before) return;
  const restore = async () => {
    // Something copied meanwhile is the person's own.
    if ((await clipboard.readText()) !== text) return;
    if (before.length) await clipboard.write(before);
    else clipboard.clear();
  };
  await clipboard.writeText(text);
  // Windows refuses the clipboard for a moment while another app reads it.
  return () => restore().catch(() => abortableDelay(150).then(restore));
}
