import { ClientError, displayName } from "@rakazo/core";
export class InvalidSpaceNameError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "Space name must be readable and between 1 and 60 characters");
    this.name = "InvalidSpaceNameError";
  }
}

export function normalizeSpaceName(name: string): string {
  const trimmed = name.trim();
  if (!displayName(trimmed, "") || trimmed.length > 60) throw new InvalidSpaceNameError();
  return trimmed;
}
