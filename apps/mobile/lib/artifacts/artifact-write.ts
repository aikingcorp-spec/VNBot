import { File } from "expo-file-system";
import { errorText } from "../api/user-error";

export function partialArtifactFile(file: File): File {
  return new File(file.parentDirectory, `${file.name}.${Math.random().toString(36).slice(2)}.part`);
}

/** Check the decoded bytes on disk before replacing a working copy from a previous read. */
export function saveArtifactBase64(file: File, contentBase64: string, size: number): void {
  const partial = partialArtifactFile(file);
  try {
    partial.create();
    partial.writeSync(contentBase64, { encoding: "base64" });
    if (partial.size !== size) throw new Error(errorText(""));
    partial.moveSync(file, { overwrite: true });
  } catch (error) {
    if (partial.exists) partial.delete();
    throw error;
  }
}
