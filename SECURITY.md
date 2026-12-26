# Security

## Reporting vulnerabilities

Report privately through [GitHub Security Advisories](https://github.com/aikingcorp-spec/VNBot/security/advisories/new) ("Report a vulnerability" on the Security tab). Do not open public GitHub issues for security bugs.

Please include:

- Steps to reproduce
- Impact (what an attacker could do)
- Whether the issue is already public

We will acknowledge your report and work on a fix. Please do not file a public issue for unfixed vulnerabilities.

## Other contact

- General support: [vnbot.run/support](https://vnbot.run/support/)
- A vulnerability that also affects a project credited in [NOTICE](NOTICE): report it to that project as well.

## Scope

This policy covers VNBot (desktop app, server and self-hosted Docker setup) in **this repository**.

Out of scope:

- Third-party AI models and their APIs
- Composio, E2B, and other external services
- Operator misconfiguration (exposed secrets, open databases, weak passwords)

## Prompt injection and outbound data

Pages, search results, files, connector data and inbound messages can carry text written to steer a bot into sending your data somewhere. The [approval mode](docs/approvals.md) controls when a bot needs permission. In **Never ask**, the bot can fetch a new site and create routines without waiting for you. Block rules still apply in all modes.

- **Fetching pages.** `web_fetch` sends its whole URL to the site it names. A run may fetch, without asking, sites named in the message you sent or in the instructions of the routine that started it, sites you approved earlier in the same run, sites you chose "Always allow" for, and the exact URLs a `web_search` returned. Sites are compared by registrable domain, so `docs.example.com` and `example.com` are one site, while each tenant of a shared host such as `github.io` is its own site. In **Ask** and **Auto**, a rule for the whole tool cannot approve a new site.
- **New sites.** In **Ask**, a card shows the full URL. In **Auto**, the reviewer checks the URL against your request or the routine's instructions. The reviewer does not receive the pages, search results or incoming messages. A pass covers that request alone. A later URL on the same new site goes through review again. When the reviewer asks for a decision or cannot review the URL, the bot posts an approval card. Webhook runs also wait for an answer. An unanswered card in an unattended run expires and the action does not run.
- **Routines.** A routine's instructions can authorize sites for future runs. After the bot reads outside content, creating a routine or changing its instructions requires a decision in **Ask** or **Auto**, even with an "Always allow" rule for that tool. In **Auto**, the approval model can make that decision. A routine that watches a command or a site needs a person in both modes.
- **Direct reads.** When the server fetches a page directly for `web_fetch` or downloads a picture for a page, it follows redirects only within the requested site. A different site needs a separate request.
- **Web search.** Queries go only to the search provider the deployment configured, not to a site the text chose, so they are not gated.
- **Connector reads.** A read sends its arguments to the connector's server. Once a run has taken in outside content, **Auto** can review reads on a connector the run has yet to use or get approval for. Webhook runs count as outside content from the start. In **Ask**, reading outside content alone does not make an ordinary read require a card.
- **Link icons.** The server fetches an icon only from a link's registrable domain, never its subdomain or path, so a link cannot leak data through DNS or the request when it is rendered.

Known gaps:

- **Shell and browser.** Commands and pages on a bot computer can reach any public host. `SANDBOX_COMPUTER_EGRESS=restricted` (see [self-hosting](docs/self-host-docker-computers.md#restricted-computer-egress)) blocks private networks and cloud metadata, not public hosts. A bot that runs `curl` or opens a page can send data anywhere the computer can reach, and page scripts can too.
- **Trusted sites and external readers.** Once a site is trusted for a run, any URL on it is allowed. If a separate service reads a page on behalf of the server, that service controls the redirects it follows.
- **Saved state.** Memory, skills and earlier conversation are treated as yours. Text that an earlier run saved there is not flagged as outside content, including a skill a routine's instructions pull in, whose sites that routine's runs may fetch.
- **Auto Review on new sites.** The reviewer is a model judging whether a site fits your words. It never reads what the run took in, but injected text can still pick the URL it judges, so it may pass a site that looks plausible for the task or data hidden in an innocent-looking URL. Choose **Ask** to review new sites yourself.

## Supported versions

We support security fixes on the current `main` branch and the latest release (beta).

There is no bug bounty program at this time.

## Dependency and image security checks

The Dependency security workflow audits the full workspace, including build and release tooling,
on pull requests and daily. High and Critical registry advisories fail the check. A package-count
assertion rejects incomplete audits, including scans of only the package-manager document in the
multi-document lockfile, and audits that omit its package-manager dependencies.

Image validation scans the app, computer and updater built for a pull request. Daily scans also
inspect both published Linux architectures for main and the latest published version release
(including betas), using read-only registry access for private packages. Artifacts retain the full vulnerability inventory,
image identity, scanner/database versions and a CycloneDX SBOM. Image scans are reporting checks:
OS advisories and bundled tools still require applicability review, including findings without
available fixes. A passing build or dependency audit is not a clean image-security verdict.

Keep Node and Debian base images pinned by digest and apply available same-release OS upgrades
when rebuilding. Keep npm available for managed stdio integrations, but update its bundled copy
separately from workspace overrides. Do not suppress a finding solely because it is in tooling.
