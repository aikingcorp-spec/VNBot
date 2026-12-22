import { expect, it } from "vitest";
import { replyPageChart } from "./reply-page-chart.js";

it("preserves the plotted columns and excludes hidden values from every chart dataset", () => {
  const snapshot = replyPageChart({
    kind: "chart",
    name: "results",
    spec: {
      title: "Results",
      data: [{ region: "Unused data source" }],
      marks: [
        {
          type: "barY",
          options: { x: "region", y: "units", href: "url", sort: { x: "-y" } },
        },
        {
          type: "dot",
          data: [
            { region: "South", units: 4, note: "Hidden per-mark data", password: "Private value" },
          ],
          options: { x: "region", y: "units", title: "password" },
        },
      ],
    },
    data: [
      { region: "North", units: 12, url: "https://example.test/private", note: "Hidden column" },
    ],
  });

  expect(snapshot.data).toEqual([{ region: "North", units: 12 }]);
  expect(snapshot.spec.marks[0]?.options.sort).toEqual({ x: "-y" });
  expect(snapshot.spec.marks[1]?.data).toEqual([
    { region: "South", units: 4, password: "[Redacted]" },
  ]);
  expect(JSON.stringify(snapshot)).not.toMatch(/Hidden|Unused|Private value|example\.test/);
});

it("projects column names before copying CSV data", () => {
  const snapshot = replyPageChart({
    kind: "chart",
    name: "sales",
    spec: { marks: [{ type: "barY", options: { x: "quarter", y: "sales" } }] },
    data: ["quarter,sales,key", "Q1,120,hidden"],
  });

  expect(snapshot.data).toEqual([{ quarter: "Q1", sales: 120 }]);
});
