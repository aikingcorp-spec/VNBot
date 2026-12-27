import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { formatCron, humanizeToolName } from "@rakazo/core";
import { cronLabels, cronUnitLabel } from "@rakazo/i18n/cron";
import { workingLabel } from "@rakazo/i18n/working-label";
import { builtinToolLabel, builtinToolNames } from "./builtin-tool-labels";
import { timeZoneLabel } from "./locale/local-timezone";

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

// The approval card text the server writes (approval-ask.ts and fleet/vault/purchase summaries).
const REVIEW = /^Review before (.+)$/su;
const REVIEW_TOOL = /^([a-z][a-z0-9_]*) → (.+)$/su;
const ALLOW_ACTION = /^Allow (.+)\?$/su;
const ARCHIVE_BOT_NAMED = /^Archive bot \((.+)\)$/su;
const ACTION_WITH_TARGET = /^(.+?) → (.+)$/su;

function translateApprovalAction(raw: string): string {
  if (raw === "Archive bot") return builtinToolLabel("archive_bot");
  const archived = ARCHIVE_BOT_NAMED.exec(raw);
  if (archived?.[1]) return `${builtinToolLabel("archive_bot")} (${archived[1]})`;
  const rawTool = REVIEW_TOOL.exec(raw);
  if (rawTool?.[1] && rawTool[2]) return `${builtinToolLabel(rawTool[1])} → ${rawTool[2]}`;
  const targeted = ACTION_WITH_TARGET.exec(raw);
  if (targeted?.[1] && targeted[2]) {
    const id = builtinToolOfStepLabel(targeted[1]);
    return id ? `${builtinToolLabel(id)} → ${targeted[2]}` : raw;
  }
  const id = builtinToolOfStepLabel(raw);
  return id ? builtinToolLabel(id) : raw;
}

const APPROVAL_CARD_TITLES: readonly Line[] = [
  [/^Run on your computer\?$/u, () => t`Run on your computer?`],
  [/^Use an app on your computer\?$/u, () => t`Use an app on your computer?`],
  [/^Use (.+) on your computer\?$/su, (app) => t`Use ${app} on your computer?`],
  [/^Update instructions\?$/u, () => t`Update instructions?`],
  [/^Create space “(.+)”\?$/su, (name) => t`Create space “${name}”?`],
  [/^Approve connection with “(.+)”\?$/su, (name) => t`Approve connection with “${name}”?`],
  [/^Decline connection with “(.+)”\?$/su, (name) => t`Decline connection with “${name}”?`],
  [/^Change (.+)’s settings\?$/su, (name) => t`Change ${name}’s settings?`],
  [/^Pay on (.+)\?$/su, (site) => t`Pay on ${site}?`],
  [/^Complete a payment on this page\?$/u, () => t`Complete a payment on this page?`],
  [/^Update “(.+)”\?$/su, (name) => t`Update “${name}”?`],
  [/^Sign in to (.+) with (.+)\?$/su, (host, title) => t`Sign in to ${host} with ${title}?`],
  [/^Pay with (.+) on (.+)\?$/su, (title, host) => t`Pay with ${title} on ${host}?`],
  [/^Create group “(.+)”\?$/su, (name) => t`Create group “${name}”?`],
  [/^Update group “(.+)”\?$/su, (name) => t`Update group “${name}”?`],
  [/^Change the model of (.+)\?$/su, (name) => t`Change the model of ${name}?`],
  [/^Schedule “(.+)” for (.+)\?$/su, (name, bot) => t`Schedule “${name}” for ${bot}?`],
  [/^Replace the instructions of (.+)\?$/su, (name) => t`Replace the instructions of ${name}?`],
];

/** The approval card's question in the reader's language; other ask text is shown as written. */
export function askCardText(text: string): string {
  const trimmed = text.trim();
  const review = REVIEW.exec(trimmed);
  if (review?.[1]) {
    const action = translateApprovalAction(review[1]);
    return t`Review before ${action}`;
  }
  const allow = ALLOW_ACTION.exec(trimmed);
  if (allow?.[1]) {
    const action = translateApprovalAction(allow[1]);
    return t`Allow ${action}?`;
  }
  for (const [pattern, renderTitle] of APPROVAL_CARD_TITLES) {
    const match = pattern.exec(trimmed);
    if (match) return renderTitle(...match.slice(1));
  }
  return text;
}

const SPACE_ISOLATION_DETAIL =
  "Bots, groups, chats, files, memory, and integrations in this space stay separate from other spaces.";
const LOGIN_CODE_DETAIL = "This types the login's authenticator code.";

/**
 * The argument names the server writes on approval cards ("In chat: No"), in the reader's
 * language. A name not listed here, such as an app's own field, stays as written.
 */
function argumentName(name: string): string | undefined {
  switch (name) {
    case "Name":
      return t`Name`;
    case "Prompt":
      return t({ message: "Prompt", context: "approval card field" });
    case "Cron":
    case "Every":
    case "Every minutes":
      return t({ message: "Repeats", context: "approval card field" });
    case "Unit":
      return t({ message: "Unit", context: "approval card field" });
    case "Start at":
      return t({ message: "Starts", context: "approval card field" });
    case "Run at":
      return t({ message: "Runs at", context: "approval card field" });
    case "Delay minutes":
      return t({ message: "After (minutes)", context: "approval card field" });
    case "Delay seconds":
      return t({ message: "After (seconds)", context: "approval card field" });
    case "Timezone":
      return t`Time zone`;
    case "In chat":
      return t({ message: "Runs in this chat", context: "approval card field" });
    case "Active":
      return t({ message: "Turned on", context: "approval card field" });
    case "Title":
      return t`Title`;
    case "Description":
      return t`Description`;
    case "Message":
    case "Text":
    case "Body":
      return t({ message: "Content", context: "approval card field" });
    case "To":
    case "Recipient email":
      return t({ message: "To", context: "approval card field" });
    case "Subject":
      return t({ message: "Subject", context: "approval card field" });
    case "Query":
      return t({ message: "Search for", context: "approval card field" });
    case "Method":
      return t({ message: "Method", context: "approval card field" });
    default:
      return undefined;
  }
}

/** A field's value in the reader's language: yes or no, a schedule in words, a zone's place. */
function argumentValue(name: string, value: string): string {
  if (value === "Yes") return t`Yes`;
  if (value === "No") return t`No`;
  if (name === "Cron" && /^\S+( \S+){4}$/.test(value.trim()))
    return formatCron(value.trim(), cronLabels(i18n.locale || "en"));
  if (name === "Unit" && (value === "minutes" || value === "hours" || value === "days"))
    return cronUnitLabel(value);
  if (name === "Timezone" && value.includes("/")) return timeZoneLabel(value);
  return value;
}

const ARGUMENT_LINE = /^([A-Z][A-Za-z ]*): (.*)$/su;

/**
 * Translates known server-written approval detail lines; other detail stays verbatim. `fields`
 * also reads "Name: value" lines, which a command or instruction text must keep as written.
 */
export function askCardDetail(detail: string, { fields = false } = {}): string {
  return detail
    .split("\n")
    .map((line) => {
      if (line === SPACE_ISOLATION_DETAIL) {
        return t`Bots, groups, chats, files, memory, and integrations in this space stay separate from other spaces.`;
      }
      if (line === LOGIN_CODE_DETAIL) {
        return t`This types the login's authenticator code.`;
      }
      const field = fields ? ARGUMENT_LINE.exec(line) : null;
      const name = field?.[1] ? argumentName(field[1]) : undefined;
      if (field?.[1] && field[2] !== undefined && name)
        return `${name}: ${argumentValue(field[1], field[2])}`;
      return line;
    })
    .join("\n");
}

/** The built-in tool a recorded step label names; the label is the humanized tool name. */
export function builtinToolOfStepLabel(label: string): string | undefined {
  return builtinToolNames().find((candidate) => humanizeToolName(candidate) === label);
}

/** A built-in tool's step label is shown translated; a connector tool's stays as recorded. */
export function toolStepLabel(label: string): string {
  const name = builtinToolOfStepLabel(label);
  return name ? builtinToolLabel(name) : label;
}

/** The site a page belongs to, without its path or query, which can hold private details. */
function siteName(activity: string | undefined): string | undefined {
  const url = activity?.match(/^(?:Reading|Opening) page: (https?:\/\/\S+)/u)?.[1];
  if (!url || !URL.canParse(url)) return undefined;
  const host = new URL(url).hostname.replace(/^www\./u, "");
  return host.includes(".") && host.length <= 40 ? host : undefined;
}

/** Only web tools can include a short site or topic. Ignore arbitrary connector detail. */
export function usingKnownTool(toolId: string, activity?: string): string {
  switch (toolId) {
    case "read_mac_mail":
      return t`Checking messages`;
    case "send_email":
    case "send_mac_message":
    case "message_user":
    case "post_to_group":
    case "broadcast_team_chat_reply":
    case "message_agent":
    case "message_group":
    case "message_bot":
    case "cloud_agent_reply":
      return t`Sending a message`;
    case "delete_email":
    case "delete_team_chat_message":
      return t`Deleting a message`;
    case "claim_email_address":
      return t`Setting up an email address`;
    case "get_team_chat_message_link":
      return t`Getting a message link`;
    case "ticket_get":
    case "board_tickets":
    case "scratchpad_list":
    case "task_catalog":
      return t`Checking your task list`;
    case "schedule_cancel":
      return t`Cancelling a schedule`;
    case "schedule_update":
      return t`Updating a schedule`;
    case "skill_manage":
    case "skill_update":
    case "skill_create":
    case "set_child_instructions":
      return t`Updating instructions`;
    case "skill_delete":
      return t`Deleting instructions`;
    case "forget_memory":
    case "delete_shared_memory":
      return t`Removing a memory`;
    case "spawn_bot":
      return t`Creating a bot`;
    case "archive_bot":
      return t`Archiving a bot`;
    case "create_space":
      return t`Creating a space`;
    case "create_group":
    case "update_group":
      return t`Setting up a group`;
    case "update_preferences":
      return t`Updating settings`;
    case "feedback":
      return t`Sending feedback`;
    case "read_meeting_transcript":
      return t`Reading meeting notes`;
    case "place_call":
    case "call_user":
      return t`Starting a call`;
    case "end_call":
      return t`Ending a call`;
    case "phone_app_usage":
      return t`Checking app usage`;
    case "paid_request":
    case "request_purchase":
    case "purchase_status":
      return t`Handling a payment request`;
    case "stop_subagent":
    case "cloud_agent_cancel":
      return t`Stopping another bot’s work`;
    case "cloud_agent_status":
      return t`Checking another bot’s progress`;
    case "connect_agent":
    case "respond_agent_connection":
      return t`Managing bot connections`;
    case "request_takeover":
      return t`Asking you to take over`;
    case "user_computer_list":
      return t`Checking available computers`;
    case "remove_mcp_server":
      return t`Disconnecting an app`;
    case "service_call":
      return t`Using an app`;
    case "suggest_approval_rule":
    case "suggest_team_learning":
      return t`Preparing a suggestion`;
    case "generate_secret":
    case "forget_secret":
    case "request_secret":
    case "secret_request":
    case "connect_credential_proxy":
      return t`Managing sign-in details`;
    case "open_path":
      return t`Opening a file or folder`;
    case "search_notes":
    case "read_note":
      return t`Checking notes`;
    case "shell":
    case "user_computer_shell":
    case "sandbox":
      return t`Running a task`;
    case "read_file":
      return t`Reading a file`;
    case "write_file":
      return t`Writing a file`;
    case "create_note":
    case "save_page":
      if (activity === "Checking your pages") return t`Checking your pages`;
      if (activity === "Reading the page kit reference") return t`Reading instructions`;
      return t`Writing a draft`;
    case "save_collection":
      return t`Writing a draft`;
    case "list_files":
    case "collections":
      return t`Looking through files`;
    case "attach_file":
      return t`Attaching a file`;
    case "launch_app":
      return t`Opening an app`;
    case "browser_navigate":
    case "browser_snapshot":
    case "web_fetch": {
      const site = siteName(activity);
      return site ? t`Reading ${site}` : t`Reading the page`;
    }
    case "web_search": {
      const detail = activity?.match(/^Searching the web: ([\p{L}\p{M} ]{1,48})$/u)?.[1]?.trim();
      if (
        !detail ||
        detail.split(" ").some((word) => word.length > 16) ||
        /password|secret|token|bearer|api ?key|mật khẩu|khóa|khoá|otp|pin|cookie/i.test(detail)
      )
        return t`Looking for information online`;
      return t`Searching the web: ${detail}`;
    }
    case "browser_run":
    case "browser_act":
      return t`Using the page`;
    case "computer_observe":
    case "user_computer_observe":
      return t`Looking at the screen`;
    case "computer_act":
    case "user_computer_act":
      return t`Operating the computer`;
    case "remember":
    case "save_memory":
    case "reflect_memory":
      return t`Saving a note to memory`;
    case "recall_memory":
    case "read_memory_archive":
    case "search_history":
    case "read_history":
      return t`Checking what I remember`;
    case "list_fleet":
      return t`Checking your bots`;
    case "update_bot":
    case "organize_bot":
    case "set_child_bot_model":
      return t`Setting up your bots`;
    case "render_plot":
      return t`Rendering a chart`;
    case "generate_image":
    case "generate_video":
      return t`Creating media`;
    case "show_products":
      return t`Showing products`;
    case "create_child_routine":
    case "create_routine":
    case "schedule_create":
      return t`Setting up the schedule`;
    case "schedule_list":
    case "schedule_events":
    case "routine_items":
      return t`Checking the schedule`;
    case "run_subagent":
    case "handoff_to_bot":
    case "cloud_agent_launch":
      return t`Asking another bot to help`;
    case "read_email":
    case "search_mac_mail":
    case "read_mac_messages":
      return t`Checking messages`;
    case "draft_mac_mail":
      return t`Writing a message`;
    case "list_calendars":
    case "list_calendar_events":
    case "workspace_calendar":
    case "list_reminders":
      return t`Checking your calendar`;
    case "create_calendar_event":
    case "create_reminder":
    case "complete_reminder":
      return t`Updating your calendar`;
    case "ticket_create":
    case "ticket_update":
    case "ticket_comment":
    case "scratchpad_add":
    case "scratchpad_update":
    case "scratchpad_remove":
      return t`Updating your task list`;
    case "skill_read":
      return t`Reading instructions`;
    case "list_secrets":
      return t`Checking sign-in details`;
    case "connect_app":
    case "add_mcp_server":
      return t`Connecting to an app`;
    case "ask_user":
      return t`Preparing a question for you`;
    case "read_phone_call":
      return t`Checking call details`;
    case "search_contacts":
    case "get_current_location":
      return t`Looking up details`;
    case "read_usage":
      return t`Checking usage details`;
    case "diagnose":
      return t`Running diagnostics`;
    case "emit_event":
      return t`Sending…`;
    default:
      return workingLabel();
  }
}

function compactStepTool(label: string): string | undefined {
  const id = builtinToolOfStepLabel(label);
  if (!id) return undefined;
  return id === "shell" || id === "user_computer_shell" ? t`Task` : builtinToolLabel(id);
}

export function usingRecordedStep(label: string, activity?: string): string {
  const id = builtinToolOfStepLabel(label);
  return id ? usingKnownTool(id, activity) : workingLabel();
}

export function finishedRecordedStep(label: string): string {
  const tool = compactStepTool(label);
  return tool ? t`Finished ${tool}` : t`Done`;
}

export function failedRecordedStep(label: string): string {
  const tool = compactStepTool(label);
  return tool ? t`Couldn't finish ${tool}` : t`Couldn't finish`;
}

export function stoppedRecordedStep(label: string): string {
  const tool = compactStepTool(label);
  return tool ? t`Stopped ${tool}` : t`Stopped`;
}
