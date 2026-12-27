import type { RecordingStore } from "@rakazo/core";
import { ClientError } from "@rakazo/core";
import { Directory, File } from "expo-file-system";
import * as z from "zod";

const RecordingMetadata = z.object({
  botId: z.string(),
  botName: z.string(),
  spaceId: z.string(),
  threadId: z.string(),
  started: z.number().nonnegative(),
  firstCaptionSeconds: z.literal(5).optional(),
});

const claimed = new Set<string>();

export function recordingStore(root: Directory): RecordingStore {
  const folder = (id: string) => new Directory(root, id);
  const audio = (id: string, index: number) => new File(folder(id), `${index}.pcm`);
  const caption = (id: string, index: number) => new File(folder(id), `${index}.txt`);
  async function commit(file: File, data: string | Uint8Array) {
    const temporary = new File(`${file.uri}.partial`);
    await temporary.write(data);
    await temporary.move(file);
  }
  return {
    async claim(id) {
      if (claimed.has(id)) throw new ClientError("CONFLICT", "Recording in use");
      claimed.add(id);
      return () => {
        claimed.delete(id);
      };
    },
    async list(onUnreadable) {
      if (!root.exists) return [];
      const result = [];
      let unreadable = 0;
      for (const entry of root.list()) {
        if (!(entry instanceof Directory)) continue;
        try {
          const meta = new File(entry, "meeting.json");
          if (!meta.exists) {
            if (entry.list().some((item) => item instanceof File && item.name.endsWith(".pcm")))
              unreadable++;
            continue;
          }
          const record = RecordingMetadata.parse(JSON.parse(await meta.text()));
          result.push({ ...record, id: entry.name });
        } catch {
          unreadable++;
        }
      }
      if (unreadable) {
        console.warn("Unreadable local meeting recordings", unreadable);
        onUnreadable?.();
      }
      return result;
    },
    async create(record) {
      const dir = folder(record.id);
      dir.create({ intermediates: true });
      await commit(new File(dir, "meeting.json"), JSON.stringify(record));
    },
    async sizes(id) {
      const blocks = folder(id)
        .list()
        .filter((item): item is File => item instanceof File && item.name.endsWith(".pcm"));
      return blocks
        .sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10))
        .map((file, index) => {
          if (file.name !== `${index}.pcm` || !file.size) throw new Error("Missing audio block");
          return file.size;
        });
    },
    append: (id, index, pcm) => commit(audio(id, index), pcm),
    read: (id, index) => audio(id, index).bytes(),
    async text(id, index) {
      const file = caption(id, index);
      return file.exists ? file.text() : undefined;
    },
    saveText: (id, index, text) => commit(caption(id, index), text),
    async remove(id) {
      folder(id).delete();
    },
  };
}
