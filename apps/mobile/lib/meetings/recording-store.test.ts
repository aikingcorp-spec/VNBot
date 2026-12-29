import { Directory } from "expo-file-system";
import { expect, it, vi } from "vitest";
import { recordingStore } from "./recording-store";

const { contents } = vi.hoisted(() => ({ contents: new Map<string, string>() }));
vi.mock("expo-file-system", () => {
  class File {
    readonly path: string;
    constructor(
      directory: Directory,
      readonly name: string,
    ) {
      this.path = `${directory.name}/${name}`;
    }
    get exists() {
      return contents.has(this.path);
    }
    async text() {
      return contents.get(this.path);
    }
  }
  class Directory {
    readonly name: string;
    constructor(name: string | Directory, subdir?: string) {
      this.name = typeof name === "string" ? name : subdir!;
    }
    get exists() {
      return true;
    }
    list() {
      if (this.name === "recordings") {
        return ["good", "damaged", "incomplete"].map((name) => new Directory(name));
      }
      return [...contents.keys()]
        .filter((path) => path.startsWith(`${this.name}/`))
        .map((path) => new File(this, path.split("/")[1]!));
    }
  }
  return { Directory, File };
});

it("lists intact meetings and preserves audio beside unreadable or missing metadata", async () => {
  const recording = {
    botId: "bot",
    botName: "Notes",
    spaceId: "space",
    threadId: "chat",
    started: 1,
  };
  contents.set("good/meeting.json", JSON.stringify(recording));
  contents.set("damaged/meeting.json", "{");
  contents.set("damaged/0.pcm", "first audio");
  contents.set("incomplete/0.pcm", "second audio");
  const unreadable = vi.fn();
  const store = recordingStore(new Directory("recordings"));
  const list = await store.list(unreadable);

  expect(list).toEqual([{ id: "good", ...recording }]);
  expect(unreadable).toHaveBeenCalledOnce();
  expect(contents.get("damaged/0.pcm")).toBe("first audio");
  expect(contents.get("incomplete/0.pcm")).toBe("second audio");
});
