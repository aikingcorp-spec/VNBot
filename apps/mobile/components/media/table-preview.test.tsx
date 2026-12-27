import * as Clipboard from "expo-clipboard";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { showAlert } from "../../lib/native/system";
import { TablePreview } from "./table-preview";

const preview = vi.hoisted(() => ({ onMessage: (_value: string) => {} }));
vi.mock("../../lib/native/system", () => ({ showAlert: vi.fn(), rtlLayout: () => false }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("./sandboxed-html-preview", () => ({
  SandboxedHtmlPreview: ({ onMessage }: typeof preview) => {
    preview.onMessage = onMessage;
    return null;
  },
}));

afterEach(() => vi.resetAllMocks());

it.each(["refused", "rejected"])("offers to retry when clipboard access is %s", async (failure) => {
  renderToStaticMarkup(
    createElement(TablePreview, {
      table: { kind: "table", text: "Example", mimeType: "text/csv", cut: false },
    }),
  );
  preview.onMessage(JSON.stringify("Example"));
  const copy = vi
    .mocked(showAlert)
    .mock.calls[0]?.[2]?.find((button) => button.text === "Copy cell");
  if (failure === "refused") vi.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  else
    vi.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error("Clipboard unavailable"));
  copy?.onPress?.();
  await vi.waitFor(() =>
    expect(showAlert).toHaveBeenLastCalledWith("Copy failed", undefined, expect.any(Array)),
  );
  vi.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(true);
  const retry = vi.mocked(showAlert).mock.lastCall?.[2]?.find((button) => button.text === "Retry");
  retry?.onPress?.();
  expect(vi.mocked(Clipboard.setStringAsync).mock.calls).toEqual([["Example"], ["Example"]]);
});
