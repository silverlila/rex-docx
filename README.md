# rex-docx

Word documents in a [Rex](https://www.superlogical.com/rex/) pane, written and edited by a coding agent.

## What it does

- Opens a `.docx` in a pane beside your agent, or starts a blank one, as a
  [react-docx](https://www.npmjs.com/package/@react-docx/core) `.tsx` the agent edits.
- Shows the document as pages and redraws on every edit.
- Saves the `.docx` where you choose.
- Sends text you select in the document to the agent's prompt.
- Adds **Docx: Open, New, Save, Save As** and **Send Selection to Agent** to Rex's command palette.
- Teaches Claude Code and Codex to use it, through a skill.

## Install

macOS 13 or later, with Rex:

```sh
curl -fsSL https://github.com/OWNER/rex-docx/releases/latest/download/install.sh | sh
```

Or with Homebrew, then run `rex-docx rex install` and `rex-docx agent setup`:

```sh
brew install OWNER/tap/rex-docx
```

From source, with Bun and Xcode's command-line tools:

```sh
bun install
./install.sh
```

## Commands

| Command | What it does |
| --- | --- |
| `rex-docx new [NAME]` | Start a blank document and print its `.tsx`. |
| `rex-docx open FILE [-b BLOCK] [--focus]` | Show a `.docx` or `.tsx` in a pane beside BLOCK; print the pane's block and the `.tsx`. |
| `rex-docx ls [--all]` | List the open document panes, or with `--all` every document. |
| `rex-docx forget DOC` | Remove a document's workspace. |
| `rex-docx convert FILE.docx` | Convert a `.docx` to `.tsx` and print its path. |
| `rex-docx render FILE.tsx [--out PATH]` | Write the `.docx` and print its path. |
| `rex-docx serve FILE [--port N] [--out PATH]` | Preview a document in the browser and print the URL. |
| `rex-docx text [-b BLOCK]` | Print the text of each page the pane shows, and any render error. |
| `rex-docx selection [-b BLOCK]` | Print the selected text and where it starts in the document. |
| `rex-docx quote [-b BLOCK]` | Print the selection as it is sent to the agent. |
| `rex-docx save [PATH] [--ask] [-b BLOCK]` | Save the `.docx` to PATH, to where it was last saved, or where you choose. |
| `rex-docx eval EXPR [-b BLOCK]` | Evaluate JavaScript in the pane's page. |
| `rex-docx agent setup` | Install the skill for Claude Code and Codex. |
| `rex-docx agent skill` | Print the skill. |
| `rex-docx rex install` | Add the Docx actions to Rex's command palette. |
| `rex-docx rex uninstall` | Remove them. |
| `rex-docx upgrade` | Install the newest release. |
| `rex-docx --version` | Print the version. |

## License

MIT
