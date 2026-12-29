import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { officeText } from "./office-text.js";

const file = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(xml)])));

describe("officeText", () => {
  it("reads the words of a Word file and nothing else in it", () => {
    const docx = file({
      "word/document.xml": `<w:document><w:p><w:r><w:t>Đơn hàng</w:t></w:r><w:r><w:t xml:space="preserve"> A&amp;B</w:t></w:r></w:p><w:p><w:t>10 áo</w:t></w:p></w:document>`,
      "word/_rels/document.xml.rels": `<Relationship Target="http://example.test/x"/>`,
      "word/vbaProject.bin": "macro",
    });
    expect(officeText(docx, 1_000)).toBe("Đơn hàng A&B\n10 áo");
    expect(officeText(docx, 4)).toBe("Đơn ");
  });

  it("reads a sheet row by row", () => {
    const xlsx = file({
      "xl/sharedStrings.xml": "<sst><si><t>Áo</t></si><si><t>Giá</t></si></sst>",
      "xl/worksheets/sheet1.xml": `<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>245000</v></c></row></sheetData>`,
    });
    expect(officeText(xlsx, 1_000)).toBe("Áo | 245000");
  });

  it("refuses a file that is not one, or that unpacks to far more than it is", () => {
    expect(() => officeText(strToU8("MZ not a document"), 1_000)).toThrow();
    const bomb = file({ "word/document.xml": "<w:p>".padEnd(40 * 1024 * 1024, " ") });
    expect(() => officeText(bomb, 1_000)).toThrow();
  });
});
