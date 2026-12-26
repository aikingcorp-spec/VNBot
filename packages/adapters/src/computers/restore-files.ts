import type { PortableFile } from "@rakazo/adapter-kit";
import { DEFAULT_HOME_ARCHIVE_LIMITS, packHome } from "../storage/home-archive.js";

export class RestoreFiles implements AsyncIterable<PortableFile> {
  constructor(
    private readonly files: AsyncIterable<PortableFile>,
    private readonly roots: AsyncIterable<string>,
    private readonly signal: AbortSignal,
    private readonly stored?: () => Promise<AsyncIterable<Uint8Array> | undefined>,
  ) {}
  async *archive(reuse?: ReadonlySet<string>) {
    const archive = await this.stored?.();
    if (archive) return yield* archive;
    for await (const root of this.roots) {
      // A lower save cap must never truncate a previously accepted revision.
      const limits = DEFAULT_HOME_ARCHIVE_LIMITS;
      yield* packHome(
        root,
        limits,
        { maxBytes: limits.maxBytes, maxFiles: limits.maxEntries },
        () => this.signal.throwIfAborted(),
        reuse,
      );
    }
  }
  [Symbol.asyncIterator]() {
    return this.files[Symbol.asyncIterator]();
  }
}
