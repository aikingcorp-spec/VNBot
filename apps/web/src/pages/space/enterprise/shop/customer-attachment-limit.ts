import { getMaxUploadSizeBytes } from "../../../../lib/bootstrap";

const customerFileMaxBytes = 20 * 1024 * 1024;

export function customerUploadMaxBytes(): number {
  return Math.min(getMaxUploadSizeBytes(), customerFileMaxBytes);
}
