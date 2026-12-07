// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ArtifactTarget } from "./artifact-open";
import { fetchArtifactBlob } from "./artifact-open";
import { useArtifactImage } from "./use-artifact-image";

vi.mock("./artifact-open", () => ({ fetchArtifactBlob: vi.fn() }));

let container: HTMLDivElement;
let root: Root;
const createObjectURL = vi.fn(() => "blob:photo");
const revokeObjectURL = vi.fn();
const artifactBlob = new Blob([new Uint8Array([0])], { type: "image/png" });

function Image({ target, enabled = true }: { target: ArtifactTarget; enabled?: boolean }) {
  const src = useArtifactImage(target, "photo", enabled);
  return src ? <img src={src} alt="" /> : null;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  vi.mocked(fetchArtifactBlob).mockResolvedValue(artifactBlob);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("shares pending and completed downloads until the last consumer leaves", async () => {
  const finish = deferred<Blob>();
  vi.mocked(fetchArtifactBlob).mockReturnValue(finish.promise);
  act(() =>
    root.render(
      <>
        <Image target={{ botId: "bot" }} />
        <Image target={{ botId: "bot" }} />
      </>,
    ),
  );
  expect(fetchArtifactBlob).toHaveBeenCalledOnce();
  await act(async () => finish.resolve(artifactBlob));
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(container.querySelectorAll("img")).toHaveLength(2);
  await act(async () =>
    root.render(
      <>
        <Image target={{ botId: "bot" }} />
        <Image target={{ botId: "bot" }} />
        <Image target={{ botId: "bot" }} />
      </>,
    ),
  );
  expect(fetchArtifactBlob).toHaveBeenCalledOnce();
  act(() => root.render(<Image target={{ botId: "bot" }} />));
  expect(revokeObjectURL).not.toHaveBeenCalled();
  act(() => root.render(null));
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:photo");
});

it("separates bot and group scopes and skips disabled consumers", async () => {
  await act(async () =>
    root.render(
      <>
        <Image target={{ botId: "same" }} />
        <Image target={{ groupId: "same" }} />
        <Image target={{ botId: "other" }} enabled={false} />
      </>,
    ),
  );
  expect(fetchArtifactBlob).toHaveBeenCalledTimes(2);
  expect(fetchArtifactBlob).toHaveBeenCalledWith({ botId: "same" }, "photo");
  expect(fetchArtifactBlob).toHaveBeenCalledWith({ groupId: "same" }, "photo");
});

it("releases a download that finishes after all consumers unmount", async () => {
  const finish = deferred<Blob>();
  vi.mocked(fetchArtifactBlob).mockReturnValue(finish.promise);
  act(() => root.render(<Image target={{ botId: "bot" }} />));
  act(() => root.render(null));
  await act(async () => finish.resolve(artifactBlob));
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:photo");
  vi.mocked(fetchArtifactBlob).mockResolvedValue(artifactBlob);
  await act(async () => root.render(<Image target={{ botId: "bot" }} />));
  expect(fetchArtifactBlob).toHaveBeenCalledTimes(2);
});

it("allows retrying a failed download after its consumers leave", async () => {
  vi.mocked(fetchArtifactBlob).mockRejectedValueOnce(new Error("unavailable"));
  await act(async () => root.render(<Image target={{ botId: "bot" }} />));
  expect(container.querySelector("img")).toBeNull();
  act(() => root.render(null));
  await act(async () => root.render(<Image target={{ botId: "bot" }} />));
  expect(container.querySelector("img")).not.toBeNull();
  expect(fetchArtifactBlob).toHaveBeenCalledTimes(2);
});

it("retries a failed download while its original consumer stays mounted", async () => {
  vi.mocked(fetchArtifactBlob).mockRejectedValueOnce(new Error("unavailable"));
  await act(async () => root.render(<Image key="first" target={{ botId: "bot" }} />));
  expect(container.querySelector("img")).toBeNull();
  expect(fetchArtifactBlob).toHaveBeenCalledOnce();

  await act(async () =>
    root.render(
      <>
        <Image key="first" target={{ botId: "bot" }} />
        <Image key="second" target={{ botId: "bot" }} />
      </>,
    ),
  );
  expect(fetchArtifactBlob).toHaveBeenCalledTimes(2);
  expect(container.querySelectorAll("img")).toHaveLength(1);
  expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:photo");
});
