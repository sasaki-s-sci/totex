# totex agent plugins

These plugins connect an agent to the canvas and status indicator of its totex terminal. Select the terminal where you run the agent, open Settings and enable MCP. Expand the agent you use below the MCP switch and copy its install command. Settings records the path to the installed app in that environment's `~/.totex/agent-executable`. The repository plugins launch that executable using Node.js on PATH.

## Codex

```sh
codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex
```

On Windows, copy the command from Settings to run both steps from PowerShell or Command Prompt.

In the Codex terminal, open `/title`, move **Thread ID** to the first position and save. Open `/hooks` to review the plugin's status hooks. The native app matches the thread ID in MCP requests with the title displayed by that terminal. This also works when multiple terminals use one Codex server. [Codex plugins](https://developers.openai.com/plugins/build/plugins) · [Terminal title settings](https://learn.chatgpt.com/docs/developer-commands?surface=cli#configure-terminal-title-items-with-title)

## Claude Code

```sh
claude plugin install totex --marketplace sasaki-s-sci/totex
```

Start Claude Code in a totex terminal opened with MCP enabled. The plugin includes both the stdio MCP connection and lifecycle hooks. [Claude Code plugin installation](https://code.claude.com/docs/en/plugins/install#add-a-marketplace-and-install-in-one-command)

## OpenCode

The Git install requires OpenCode 2.0.15 or later in the 2.x series.

```sh
opencode plugin add "github:sasaki-s-sci/totex#main::path:plugins/totex"
```

For OpenCode 2.x, run `opencode` in each totex terminal. The CLI plugin registers the session displayed by that terminal, and the shared server supplies its session ID on MCP tool calls. When the same session is displayed in two terminals, open it in just one to select its destination. For a fixed revision, replace `main` in the install command with a release tag containing the plugin or its full commit hash. [Plugin installation](https://opencode.ai/docs/plugins/#manage) · [CLI plugins](https://opencode.ai/docs/build/plugins/cli/) · [MCP session IDs](https://opencode.ai/docs/mcp-servers/#context)

OpenCode 2.5.1 also routes calls from child sessions before they are displayed. In 2.0.15, a child session that has never been displayed can receive a routing error.

For OpenCode 1.x, choose **1.x** in Settings and run its command once. It installs the bundled adapter in the agent's global `plugins/totex-status.js`. OpenCode loads it at startup. [OpenCode 1.x plugins](https://opencode.ai/v1/docs/plugins/)

## Migrating an existing registration

If you previously used totex's generated setup commands, remove the old user MCP entry before enabling the marketplace plugin:

- Codex — `codex mcp remove totex`.
- Claude Code — `claude mcp remove --scope user totex`.
- OpenCode — remove the old `mcp.totex` entry from the configuration where you added it. When moving to 2.x, also remove the old `plugins/totex-status.js` installed by totex. The 1.x install command updates that file in place.

For Codex and Claude Code, remove the old hook handlers with `statusMessage` equal to `totex status` and a command containing totex's `--agent-hook`. These are in the respective agents' `hooks.json` and `settings.json`. Preserve other handlers, including any in the same event group.
