# Account and billing

Manage your sign-in, preferences, data and plan.

Open **Settings** from the account menu (your avatar at the bottom of the sidebar).

## Preferences

**Settings → General** holds your name, **Appearance** (light, dark or system), **Sidebar density**,
**Language** and **Timezone**. Routines run on your timezone.

Under **Advanced**:

- **Send with Enter**: on by default on desktop, off on touch devices.
- **Stream replies**: show replies as they're written.
- **Show tool activity**: list the tools a bot used under its reply. Off by default.
- **Load web images automatically**: show images from outside sites in chat.

Links in a chat open directly. Turn off **Open links without asking** to be asked first; you can then
choose **Always open** for a site you trust. Those sites are listed under **Trusted sites**, where you
can remove them.

## Sign-in and security

Under **Security** you can **Change password** and **Add passkey** to sign in with your device
instead of a password. Some actions, such as exporting data, ask you to confirm it's you first.

## Credentials

**Settings → Vault** lists the API keys and website logins your bots can use. Protected values
show only after you confirm it's you.
You can add one, replace its value, or remove it. See [Reusable credentials](./bot-secrets.md).

## Organizations

Keep work and personal use apart, each with its own bots and billing. The account menu names the
organization you're in; open it to switch to another or choose **New organization** (on mobile, the
**Organization** row under **Account**). Rename or delete the current one in
**Settings → Organization**; deleting one cancels its plan and removes its bots and data.

To bring your team in, open **Members** there (on mobile, the **Organization** row under
**Account**, then **Organization settings**), enter an email and choose **Invite**. Each person
gets a private space of their own; [share a space](./spaces.md#share-a-space) to work together.
The owner and admins invite people, change roles and remove members.

## Usage

On web and desktop, **Settings → Usage** shows runs, tokens and cost by model. On mobile,
**Settings** shows a **Usage** summary. For a breakdown by model, type `/` at the start of a draft
in a bot chat and choose **Settings: Usage**.

## Your data

In **Settings → General**:

- **Export data** downloads a ZIP with chats, files and bot workspaces. Side chats and private
  chat attachments stay on the original server. Large workspace files and unreadable files may
  also be missing. Save these separately before deleting the originals.
- **Import data** loads an export, for example to move between two VNBot servers.
- **Import an agent** brings in an OpenClaw, Hermes or ChatGPT assistant. See
  [Import an agent](./import-an-agent.md).
- **Delete account** emails you a code, then permanently deletes your account and data.

## Billing

On a server with billing, **Settings → Billing** shows your plan and what it includes. See
[pricing](https://vnbot.run/pricing/) for current VNBot plans. A server you run yourself has no plan
unless its operator sets one up.

With your own [model subscription](./model-subscriptions.md) or [model provider](./models.md) key,
your provider's allowance and billing apply.
