import { AGENT_IMPORT_ARCHIVE_LIMITS, openAgentImportArchive } from "./archive.js";

/** A document from a stranger: small enough to open here, whatever it claims to hold. */
const LIMITS = {
  ...AGENT_IMPORT_ARCHIVE_LIMITS,
  archiveBytes: 20 * 1024 * 1024,
  entries: 2_000,
  fileBytes: 8 * 1024 * 1024,
  readBytes: 24 * 1024 * 1024,
};
const MAX_SHEETS = 10;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml: string) =>
  xml.replace(/&(?:#(\d{1,7})|([a-z]{2,4}));/g, (whole, code?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const point = Number(code);
    return point <= 0x10ffff ? String.fromCodePoint(point) : "";
  });
const runs = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}(?: [^<>]*)?>([^<]*)</${tag}>`, "g"))]
    .map(([, text = ""]) => text)
    .join("");

/**
 * The words of a Word, Excel or PowerPoint file, up to `max` characters. Only its text parts are
 * read, as text: nothing in it runs, links out or is followed. Throws when it is not such a file.
 */
export function officeText(bytes: Uint8Array, max: number): string {
  // Only a ZIP: the importer behind this also opens gzip, which no such document is.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("Not an Office document");
  const archive = openAgentImportArchive(bytes, LIMITS, {
    findHome: false,
    keepTexts: false,
    keepUnsupported: true,
  });
  const read = (path: string) => new TextDecoder().decode(archive.readBytes(path));
  const numbered = (pattern: RegExp) =>
    archive.paths
      .flatMap((path) => {
        const number = pattern.exec(path)?.[1];
        return number ? [{ path, number: Number(number) }] : [];
      })
      .sort((a, b) => a.number - b.number)
      .map(({ path }) => path);
  const lines: string[] = [];
  let length = 0;
  const add = (line: string) => {
    const text = plain(line).trim();
    if (!text) return length < max;
    lines.push(text);
    length += text.length + 1;
    return length < max;
  };
  const paragraphs = (path: string, end: string, tag: string) =>
    read(path)
      .split(end)
      .every((part) => add(runs(part, tag)));

  if (archive.paths.includes("word/document.xml")) paragraphs("word/document.xml", "</w:p>", "w:t");
  for (const slide of numbered(/^ppt\/slides\/slide(\d+)\.xml$/))
    if (!paragraphs(slide, "</a:p>", "a:t")) break;
  const sheets = numbered(/^xl\/worksheets\/sheet(\d+)\.xml$/).slice(0, MAX_SHEETS);
  if (sheets.length) {
    const shared = archive.paths.includes("xl/sharedStrings.xml")
      ? read("xl/sharedStrings.xml")
          .split("</si>")
          .map((item) => runs(item, "t"))
      : [];
    const cell = (xml: string) => {
      const value = runs(xml, "v");
      if (/<c [^<>]*t="s"/.test(xml)) return shared[Number(value)] ?? "";
      return value || runs(xml, "t");
    };
    for (const sheet of sheets)
      if (
        !read(sheet)
          .split("</row>")
          .every((row) => add(row.split("</c>").map(cell).filter(Boolean).join(" | ")))
      )
        break;
  }
  return lines.join("\n").slice(0, max);
}
