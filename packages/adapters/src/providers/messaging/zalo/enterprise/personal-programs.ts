// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { abortableDelay, withAbort } from "@rakazo/core";
import { deferred } from "./deferred.js";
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
  settled: boolean;
  program?: ReturnType<typeof startProgram>;
  /** Settles once the first account's program said what it takes, or that account gave up. */
  begun: ReturnType<typeof deferred<void>>;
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
    let found: Group | undefined;
    for (;;) {
      signal.throwIfAborted();
      const alike = [...this.groups].filter(
        (group) => group.source === source && group.cohort === placement.cohort,
      );
      found = alike.find(
        ({ members, program }) => members.size < PERSONAL_LIMIT && program?.available(),
      );
      const beginning = alike.find(({ settled }) => !settled);
      if (found || !beginning) break;
      // At a restart they all come at once; waiting for the first keeps them in one program.
      await withAbort(beginning.begun.promise, signal);
    }
    const group: Group = found ?? {
      source,
      cohort: placement.cohort,
      members: new Set(),
      settled: false,
      begun: deferred<void>(),
    };
    const settle = () => {
      group.settled = true;
      group.begun.resolve();
    };
    group.members.add(placement);
    this.groups.add(group);
    const crash = () => {
      if (this.groups.delete(group)) split(group.members);
    };
    return {
      group,
      open: (emit: Emit) => {
        signal.throwIfAborted();
        if (!group.program) {
          group.program = this.launch(source);
          void group.program.known.then(settle);
        }
        return group.program.open(emit, signal, true, crash);
      },
      leave: () => {
        group.members.delete(placement);
        if (group.members.size) return;
        this.groups.delete(group);
        settle();
      },
    };
  }
}
