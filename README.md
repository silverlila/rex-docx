# rex-docx

Word documents in a [Rex](https://www.superlogical.com/rex/) pane, edited by a coding agent.

`rex-docx` converts a `.docx` into a [react-docx](https://www.npmjs.com/package/@react-docx/core) module,
`<stem>.tsx`, and previews that module live in a Ladybird pane beside you. Edit the `.tsx` and the pane
redraws within about a second, and `<stem>.edited.docx` is written again. The original `.docx` is never
overwritten: conversion is lossy, and what it could not keep is reported when it runs.

## Install

Needs Node 25, pnpm, Rex, and Ladybird at `/Applications/Ladybird.app`.

```sh
pnpm install
./install.sh
```

`install.sh` links `~/.local/bin/rex-docx` and `~/.config/rex/docx.lua` into this repo, adds
`require("docx")` to `~/.config/rex/init.lua` once, reloads the Rex config, and prints what it changed.

## Commands

| Command | What it does |
| --- | --- |
| `rex-docx open FILE [-b BLOCK]` | Show FILE (`.docx` or `.tsx`) in a Rex pane: focus the pane already showing it, or split a new one beside BLOCK (default `$REX_BLOCK`) without taking focus. Prints the pane's block id. |
| `rex-docx ls` | List the open document panes, one per line: block, file, output, URL. |
| `rex-docx convert FILE.docx` | Write `FILE.tsx` and its `assets/` beside the `.docx`; print the `.tsx` path. An existing `.tsx` is kept. |
| `rex-docx render FILE.tsx [--out PATH]` | Write the document, by default `FILE.edited.docx`; print its path. |
| `rex-docx serve FILE [--port N] [--out PATH]` | Preview FILE live on 127.0.0.1 and print the URL. |
| `rex-docx pane FILE` | What a document pane runs: the preview server plus Ladybird, drawing into the terminal. |

In Rex, **Shift+Cmd+D** asks for a file, relative to the focused pane's directory, and opens it in a pane
beside it. Closing the pane stops its server and Ladybird.

## For agents

- **Edit the `.tsx`, never the `.docx`.** The `.tsx` is the source of truth. Opening `report.docx` when
  `report.tsx` already exists resumes that `.tsx` rather than converting again.
- **Show the document with `rex-docx open report.docx`.** It prints the pane's block id; running it again
  focuses the same pane instead of opening another.
- **The output lands in `report.edited.docx`**, beside the `.tsx`, after every edit that renders. An edit
  that fails to render keeps the last good preview and shows the error on the page.
- `rex-docx ls` shows which documents are open, and where each one's output goes.
