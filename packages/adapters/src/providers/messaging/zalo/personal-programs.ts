import { abortableDelay } from "@rakazo/core";
import { startProgram } from "./process.js";
import type { Emit } from "./protocol.js";
import { PERSONAL_LIMIT } from "./protocol.js";

export const START_SPACING_MS = 200;

export type Placement = {
  cohort?: object;
  delay?: number;
};

type Group = {
  source: string;
  cohort?: object;
  members: Set<Placement>;
  program?: ReturnType<typeof startProgram>;
};

/** When the process dies there is no reliable way to name the culprit. Split its accounts
 * in half each time, so a repeat offender ends up alone after at most five crashes. */
function split(members: Set<Placement>) {
  const halves = [{}, {}];
  let index = 0;
  for (const member of members) {
    member.cohort = halves[index % 2];
    member.delay = index++ * START_SPACING_MS;
  }
}

export class PersonalPrograms {
  private groups = new Set<Group>();
  constructor(private launch = startProgram) {}

  async reserve(source: string, placement: Placement, signal: AbortSignal) {
    if (placement.delay) {
      await abortableDelay(placement.delay, signal);
      placement.delay = 0;
    }
    signal.throwIfAborted();
    const group: Group = [...this.groups].find(
      (candidate) =>
        candidate.source === source &&
        candidate.cohort === placement.cohort &&
        candidate.members.size < PERSONAL_LIMIT &&
        candidate.program?.available(),
    ) ?? { source, cohort: placement.cohort, members: new Set() };
    group.members.add(placement);
    this.groups.add(group);
    const crash = () => {
      if (this.groups.delete(group)) split(group.members);
    };
    return {
      group,
      open: (emit: Emit) => {
        signal.throwIfAborted();
        group.program ??= this.launch(source);
        return group.program.open(emit, signal, true, crash);
      },
      leave: () => {
        group.members.delete(placement);
        if (!group.members.size) this.groups.delete(group);
      },
    };
  }
}
