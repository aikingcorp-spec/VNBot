import type { MessageBlock } from "@rakazo/contracts";
import { parsePlotData } from "@rakazo/core/plot";
import { redactBindings, redactSensitiveText } from "@rakazo/logging";

const channels = new Set(
  "x x1 x2 y y1 y2 fx fy z r fill stroke opacity fillOpacity strokeOpacity symbol size length rotate text title dx dy".split(
    " ",
  ),
);
const markOptions = new Set(
  "curve tension strokeWidth strokeDasharray strokeLinecap strokeLinejoin inset insetTop insetBottom insetLeft insetRight rx ry rx1 rx2 ry1 ry2 tip anchor lineAnchor textAnchor fontSize fontWeight fontFamily interval threshold thresholds binWidth bandwidth".split(
    " ",
  ),
);
const sortOptions = new Set(
  "x y fx fy color opacity symbol r length limit reduce reverse".split(" "),
);
const plotOptions = new Set(
  "width height marginLeft marginRight marginTop marginBottom grid inset x y fx fy color r opacity symbol length projection".split(
    " ",
  ),
);
const scaleOptions = new Set(
  "type label domain range reverse clamp nice zero grid axis ticks tickFormat tickSize tickPadding tickRotate interval padding paddingInner paddingOuter scheme".split(
    " ",
  ),
);
const transformOptions = new Set(
  "x x1 x2 y y1 y2 z fill stroke r text title basis k anchor strict thresholds interval reduce sort reverse".split(
    " ",
  ),
);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function scalar(value: unknown) {
  if (typeof value === "string") return redactSensitiveText(value);
  if (value == null || typeof value === "boolean" || typeof value === "number") return value;
  if (value instanceof Date) return value.toISOString();
}

function safeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scalar);
  return scalar(value);
}

function options(value: unknown, allowed: ReadonlySet<string>) {
  return Object.fromEntries(
    Object.entries(record(value))
      .filter(([key]) => allowed.has(key))
      .map(([key, value]) => [key, safeValue(value)]),
  );
}

/** A Page keeps the visible chart channels and cannot expose other dataset columns. */
export function replyPageChart(block: Extract<MessageBlock, { kind: "chart" }>) {
  const { spec, data } = block;
  const marks = Array.isArray(spec.marks) ? spec.marks.map(record) : [];
  const facet = options(spec.facet, channels);
  const plot = Object.fromEntries(
    Object.entries(spec)
      .filter(([key]) => plotOptions.has(key))
      .map(([key, value]) => [
        key,
        value && typeof value === "object" ? options(value, scaleOptions) : scalar(value),
      ]),
  );
  const sharedColumns = new Set<string>();
  function rows(input: unknown[], columns: ReadonlySet<string>) {
    // The live renderer also accepts CSV lines. Parse them before selecting columns.
    const normalized =
      input.length > 1 &&
      typeof input[0] === "string" &&
      input[0].includes(",") &&
      input.every((row) => typeof row === "string")
        ? parsePlotData("chart.csv", input.join("\n"))
        : input;
    return normalized.map((row) => {
      if (Array.isArray(row)) return row.slice(0, 2).map(scalar);
      if (row === null || typeof row !== "object") return scalar(row);
      return redactBindings(
        Object.fromEntries(
          Object.entries(row)
            .filter(([key]) => columns.has(key))
            .map(([key, value]) => [key, scalar(value)]),
        ),
      );
    });
  }
  function columnNames(values: Record<string, unknown>) {
    return Object.entries(values).flatMap(([key, value]) =>
      channels.has(key) && typeof value === "string" ? [value] : [],
    );
  }
  const facetColumns = columnNames(facet);
  const pageMarks = marks.map((mark) => {
    const markChannels = options(mark.options, channels);
    const sort = record(mark.options).sort;
    const columns = new Set([...facetColumns, ...columnNames(markChannels)]);
    const rawTransform = record(mark.transform);
    const transform =
      typeof rawTransform.name === "string"
        ? {
            name: scalar(rawTransform.name),
            outputs: options(rawTransform.outputs, transformOptions),
          }
        : undefined;
    const markData = Array.isArray(mark.data) ? rows(mark.data, columns) : undefined;
    if (!markData) for (const column of columns) sharedColumns.add(column);
    return {
      type: scalar(mark.type),
      options: {
        ...options(mark.options, markOptions),
        ...markChannels,
        ...(sort && typeof sort === "object" ? { sort: options(sort, sortOptions) } : {}),
      },
      ...(transform ? { transform } : {}),
      ...(markData ? { data: markData } : {}),
    };
  });
  const facetData = record(spec.facet).data;
  return {
    spec: {
      ...plot,
      title: scalar(spec.title),
      marks: pageMarks,
      ...(Object.keys(facet).length
        ? {
            facet: {
              ...facet,
              ...(Array.isArray(facetData) ? { data: rows(facetData, new Set(facetColumns)) } : {}),
            },
          }
        : {}),
    },
    data: rows(data, sharedColumns),
  };
}
