import type { PortableFile } from "@rakazo/adapter-kit";
import { DEFAULT_HOME_ARCHIVE_LIMITS, packHome } from "../storage/home-archive.js";

export class RestoreFiles implements AsyncIterable<PortableFile> {
  constructor(
    private readonly files: AsyncIterable<PortableFile>,
    private readonly roots: AsyncIterable<string>,
    private readonly signal: AbortSignal,
    private readonly stored?: (
      signal: AbortSignal,
    ) => Promise<AsyncIterable<Uint8Array> | undefined>,
  ) {}
  async *archive(
    reuse?: ReadonlySet<string> | (() => Promise<ReadonlySet<string> | undefined>),
    signal: AbortSignal = this.signal,
  ) {
    const active = signal === this.signal ? this.signal : AbortSignal.any([this.signal, signal]);
    const archive = await this.stored?.(active);
    if (archive) return yield* archive;
    const reused = typeof reuse === "function" ? await reuse() : reuse;
    for await (const root of this.roots) {
      // A lower save cap must never truncate a previously accepted revision.
      const limits = DEFAULT_HOME_ARCHIVE_LIMITS;
      yield* packHome(
        root,
        limits,
        { maxBytes: limits.maxBytes, maxFiles: limits.maxEntries },
        () => active.throwIfAborted(),
        reused,
      );
    }
  }
  [Symbol.asyncIterator]() {
    return this.files[Symbol.asyncIterator]();
  }
}
