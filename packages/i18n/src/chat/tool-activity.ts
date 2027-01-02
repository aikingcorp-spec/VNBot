import { t } from "@lingui/core/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { liveActivityLine } from "@rakazo/core";
import { modelRetryLabel } from "../run-error.js";
import { builtinToolLabel, builtinToolNames } from "./builtin-tool-labels.js";

// The server writes these status lines in English (describeToolActivity in the adapters); the
// client shows them in the reader's language. Order matters: a specific prefix comes first.
type Line = readonly [pattern: RegExp, render: (...groups: string[]) => string];
const LINES: readonly Line[] = [
  [/^Running a browser script$/u, () => t`Running a browser script`],
  [/^Running in a sandbox$/u, () => t`Running in a sandbox`],
  [/^Checking your computers$/u, () => t`Checking your computers`],
  [/^Looking at your computer$/u, () => t`Looking at your computer`],
  [/^Using your computer$/u, () => t`Using your computer`],
  [/^Opening an app$/u, () => t`Opening an app`],
  [/^Requesting control$/u, () => t`Requesting control`],
  [/^Asking you a question$/u, () => t`Asking you a question`],
  [/^Connecting an app$/u, () => t`Connecting an app`],
  [/^Sending a message$/u, () => t`Sending a message`],
  [/^Requesting a secret$/u, () => t`Requesting a secret`],
  [/^Generating a secret$/u, () => t`Generating a secret`],
  [/^Checking saved secrets$/u, () => t`Checking saved secrets`],
  [/^Making an authenticated request$/u, () => t`Making an authenticated request`],
  [/^Removing a secret$/u, () => t`Removing a secret`],
  [/^Generating an image$/u, () => t`Generating an image`],
  [/^Generating video$/u, () => t`Generating video`],
  [/^Connecting a credential proxy$/u, () => t`Connecting a credential proxy`],
  [/^Starting a cloud agent$/u, () => t`Starting a cloud agent`],
  [/^Checking cloud agent status$/u, () => t`Checking cloud agent status`],
  [/^Replying to cloud agent$/u, () => t`Replying to cloud agent`],
  [/^Canceling cloud agent$/u, () => t`Canceling cloud agent`],
  [/^Requesting a purchase$/u, () => t`Requesting a purchase`],
  [/^Checking purchase status$/u, () => t`Checking purchase status`],
  [/^Making a paid request$/u, () => t`Making a paid request`],
  [/^Saving to memory$/u, () => t`Saving to memory`],
  [/^Checking memory$/u, () => t`Checking memory`],
  [/^Removing from memory$/u, () => t`Removing from memory`],
  [/^Reflecting on memory$/u, () => t`Reflecting on memory`],
  [/^Searching chat history$/u, () => t`Searching chat history`],
  [/^Reading chat history$/u, () => t`Reading chat history`],
  [/^Reading meeting transcript$/u, () => t`Reading meeting transcript`],
  [/^Replying in team chat$/u, () => t`Replying in team chat`],
  [/^Replying on Telegram$/u, () => t`Replying on Telegram`],
  [/^Getting message link$/u, () => t`Getting message link`],
  [/^Deleting team chat message$/u, () => t`Deleting team chat message`],
  [/^Checking calendars$/u, () => t`Checking calendars`],
  [/^Checking calendar events$/u, () => t`Checking calendar events`],
  [/^Creating a calendar event$/u, () => t`Creating a calendar event`],
  [/^Checking reminders$/u, () => t`Checking reminders`],
  [/^Creating a reminder$/u, () => t`Creating a reminder`],
  [/^Completing a reminder$/u, () => t`Completing a reminder`],
  [/^Checking phone usage$/u, () => t`Checking phone usage`],
  [/^Checking usage$/u, () => t`Checking usage`],
  [/^Searching notes$/u, () => t`Searching notes`],
  [/^Reading a note$/u, () => t`Reading a note`],
  [/^Creating a note$/u, () => t`Creating a note`],
  [/^Searching contacts$/u, () => t`Searching contacts`],
  [/^Reading messages$/u, () => t`Reading messages`],
  [/^Searching Mail$/u, () => t`Searching Mail`],
  [/^Reading Mail$/u, () => t`Reading Mail`],
  [/^Drafting an email$/u, () => t`Drafting an email`],
  [/^Checking your location$/u, () => t`Checking your location`],
  [/^Reading email$/u, () => t`Reading email`],
  [/^Deleting email$/u, () => t`Deleting email`],
  [/^Setting up an email address$/u, () => t`Setting up an email address`],
  [/^Sending an email$/u, () => t`Sending an email`],
  [/^Checking tasks and skills$/u, () => t`Checking tasks and skills`],
  [/^Checking routine items$/u, () => t`Checking routine items`],
  [/^Checking scratchpad$/u, () => t`Checking scratchpad`],
  [/^Adding to scratchpad$/u, () => t`Adding to scratchpad`],
  [/^Updating scratchpad$/u, () => t`Updating scratchpad`],
  [/^Removing from scratchpad$/u, () => t`Removing from scratchpad`],
  [/^Checking collections$/u, () => t`Checking collections`],
  [/^Saving collection$/u, () => t`Saving collection`],
  [/^Checking workspace calendar$/u, () => t`Checking workspace calendar`],
  [/^Scheduling a routine$/u, () => t`Scheduling a routine`],
  [/^Checking schedules$/u, () => t`Checking schedules`],
  [/^Checking scheduled runs$/u, () => t`Checking scheduled runs`],
  [/^Updating schedule$/u, () => t`Updating schedule`],
  [/^Canceling schedule$/u, () => t`Canceling schedule`],
  [/^Ending the call$/u, () => t`Ending the call`],
  [/^Calling you$/u, () => t`Calling you`],
  [/^Placing a phone call$/u, () => t`Placing a phone call`],
  [/^Reading call transcript$/u, () => t`Reading call transcript`],
  [/^Stopping helper$/u, () => t`Stopping helper`],
  [/^Creating a bot$/u, () => t`Creating a bot`],
  [/^Checking your bots$/u, () => t`Checking your bots`],
  [/^Checking bot settings$/u, () => t`Checking bot settings`],
  [/^Checking preferences$/u, () => t`Checking preferences`],
  [/^Updating bot settings$/u, () => t`Updating bot settings`],
  [/^Archiving a bot$/u, () => t`Archiving a bot`],
  [/^Messaging a bot$/u, () => t`Messaging a bot`],
  [/^Messaging a group$/u, () => t`Messaging a group`],
  [/^Publishing an event$/u, () => t`Publishing an event`],
  [/^Updating preferences$/u, () => t`Updating preferences`],
  [/^Suggesting an approval rule$/u, () => t`Suggesting an approval rule`],
  [/^Running diagnostics$/u, () => t`Running diagnostics`],
  [/^Sending feedback$/u, () => t`Sending feedback`],
  [/^Requesting an agent connection$/u, () => t`Requesting an agent connection`],
  [/^Responding to connection request$/u, () => t`Responding to connection request`],
  [/^Messaging another agent$/u, () => t`Messaging another agent`],
  [/^Running a script$/u, () => t`Running a script`],
  [/^Switching to computer mode$/u, () => t`Switching to computer mode`],
  [/^Finishing computer work$/u, () => t`Finishing computer work`],
  [/^Asking the bot$/u, () => t`Asking the bot`],
  [/^Pressing phone keys$/u, () => t`Pressing phone keys`],
  [/^Waiting on hold$/u, () => t`Waiting on hold`],
  [/^Continuing the call$/u, () => t`Continuing the call`],
  [/^Reading a page$/u, () => t`Reading a page`],
  [/^Opening a page$/u, () => t`Opening a page`],
  [/^Showing products$/u, () => t`Showing products`],
  [/^Attaching a screenshot$/u, () => t`Attaching a screenshot`],
  [/^Checking your pages$/u, () => t`Checking your pages`],
  [/^Searching memory archive$/u, () => t`Searching memory archive`],
  [/^Reading memory archive$/u, () => t`Reading memory archive`],
  [/^Suggesting a team learning$/u, () => t`Suggesting a team learning`],
  [/^Running a command$/u, () => t`Running a task`],
  [/^Running on your computer$/u, () => t`Running on your computer`],
  [/^Checking files$/u, () => t`Checking files`],
  [/^Searching the web$/u, () => t`Searching the web`],
  [/^Reading a file$/u, () => t`Reading a file`],
  [/^Writing a file$/u, () => t`Writing a file`],
  [/^Attaching a file$/u, () => t`Attaching a file`],
  [/^Opening a file$/u, () => t`Opening a file`],
  [/^Running on your computer: (.*)$/su, (detail) => t`Running on your computer: ${detail}`],
  [/^Running: (.*)$/su, (detail) => t`Running: ${detail}`],
  [/^Rendering a chart$/u, () => t`Rendering a chart`],
  [/^Connecting MCP server: (.*)$/su, (detail) => t`Connecting MCP server: ${detail}`],
  [/^Removing MCP server: (.*)$/su, (detail) => t`Removing MCP server: ${detail}`],
  [/^Finding a tool$/u, () => t`Finding a tool`],
  [/^Finding a service: (.*)$/su, (detail) => t`Finding a service: ${detail}`],
  [/^Looking at the screen$/u, () => t`Looking at the screen`],
  [/^Looking at (.*)$/su, (detail) => t`Looking at ${detail}`],
  [/^Opening page: (.*)$/su, (detail) => t`Opening page: ${detail}`],
  [/^Reading the page kit reference$/u, () => t`Reading the page kit reference`],
  [/^Reading the page$/u, () => t`Reading the page`],
  [/^Reading page: (.*)$/su, (detail) => t`Reading page: ${detail}`],
  [/^Reading skill: (.*)$/su, (detail) => t`Reading skill: ${detail}`],
  [/^Reading (.+) from (.+)$/su, (file, name) => t`Reading ${file} from ${name}`],
  [/^Reading (.*)$/su, (detail) => t`Reading ${detail}`],
  [/^Writing the page code$/u, () => t`Writing the page code`],
  [/^Writing (.*)$/su, (detail) => t`Writing ${detail}`],
  [/^Listing (.*)$/su, (detail) => t`Listing ${detail}`],
  [/^Attaching (.*)$/su, (detail) => t`Attaching ${detail}`],
  [/^Opening (.*)$/su, (detail) => t`Opening ${detail}`],
  [/^Using the page$/u, () => t`Using the page`],
  [/^Operating the computer$/u, () => t`Operating the computer`],
  [/^Delegating to helper: (.*)$/su, (detail) => t`Delegating to helper: ${detail}`],
  [/^Creating space: (.*)$/su, (detail) => t`Creating space: ${detail}`],
  [/^Checking your bots$/u, () => t`Checking your bots`],
  [/^Looking up the shop's products$/u, () => t`Looking up the shop's products`],
  [/^Sending a shop file$/u, () => t`Sending a shop file`],
  [/^Reading the customer's file$/u, () => t`Reading the customer's file`],
  [/^Asking the shop$/u, () => t`Asking the shop`],
  [/^Making a picture for the customer$/u, () => t`Making a picture for the customer`],
  [/^Noting what the customer needs$/u, () => t`Noting what the customer needs`],
  [/^Checking the shop$/u, () => t`Checking the shop`],
  [/^Reading customer care$/u, () => t`Reading customer care`],
  [/^Sending to the customer$/u, () => t`Sending to the customer`],
  [/^Changing how one customer is treated$/u, () => t`Changing how one customer is treated`],
  [/^Changing customer care$/u, () => t`Changing customer care`],
  [/^Creating group: (.*)$/su, (detail) => t`Creating group: ${detail}`],
  [/^Updating group: (.*)$/su, (detail) => t`Updating group: ${detail}`],
  [/^Organizing the sidebar$/u, () => t`Organizing the sidebar`],
  [/^Rewriting a bot's instructions$/u, () => t`Rewriting a bot's instructions`],
  [/^Setting a bot's model$/u, () => t`Setting a bot's model`],
  [/^Scheduling routine: (.*)$/su, (detail) => t`Scheduling routine: ${detail}`],
  [/^Saving a note to memory$/u, () => t`Saving a note to memory`],
  [/^Saving shared memory: (.*)$/su, (detail) => t`Saving shared memory: ${detail}`],
  [/^Deleting shared memory: (.*)$/su, (detail) => t`Deleting shared memory: ${detail}`],
  [/^Searching the web: (.*)$/su, (detail) => t`Searching the web: ${detail}`],
  [/^Creating skill: (.*)$/su, (detail) => t`Creating skill: ${detail}`],
  [/^Updating skill: (.*)$/su, (detail) => t`Updating skill: ${detail}`],
  [/^Deleting skill: (.*)$/su, (detail) => t`Deleting skill: ${detail}`],
  [/^Running tools$/u, () => t`Running tools`],
  [/^Using service: (.*)$/su, (detail) => t`Using service: ${detail}`],
  [/^Using ([^:\s]+): (.*)$/su, (server, tool) => t`Using ${server}: ${tool}`],
  [
    /^Using (\S+)$/u,
    (name) => {
      const tool = builtinToolLabel(name);
      return t`Using ${tool}`;
    },
  ],
  [/^Using (.+)$/su, (name) => t`Using ${name}`],
  [/^Using $/u, () => t`Using a tool`],
];

// The server trims each line, so a call whose detail is still empty arrives as "Reading" or
// "Searching the web:"; the trailing space it lost is restored before matching.
function render(line: string): string | undefined {
  for (const candidate of [line, `${line} `]) {
    for (const [pattern, render] of LINES) {
      const match = pattern.exec(candidate);
      if (match) return render(...match.slice(1)).trim();
    }
  }
  return undefined;
}

/** Whether the line is one the server writes, so it has a translated form. */
export function isToolActivityLine(line: string): boolean {
  return render(line) !== undefined;
}

/** A connector can supply its own label without the usual “Using” prefix. */
export function toolActivityLine(line: string, toolId?: string): string {
  const translated = render(line);
  if (translated !== undefined) return translated;
  if (!toolId || builtinToolNames().includes(toolId)) return line;
  const name = line;
  return t`Using ${name}`;
}

export function localizedLiveActivity(
  messages: readonly { id: string; blocks: readonly MessageBlock[] }[],
) {
  const activity = liveActivityLine(messages);
  const retryLabel = modelRetryLabel(activity);
  const text = activity?.text.trim();
  return { retryLabel, label: retryLabel ?? (text ? toolActivityLine(text) : undefined) };
}
