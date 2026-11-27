-- Word documents in a Rex pane. Shift+Cmd+D offers recent documents and those
-- in the focused pane's folder (or takes a typed path to a .docx, or the
-- react-docx .tsx made from one) and opens a live preview of the chosen one in a
-- pane beside the focused pane. The pane runs `rex-docx pane FILE`: a preview server, and a
-- WebKit window that macOS keeps over the pane, drawing the page. The action
-- runs `rex-docx open`, which focuses a pane already showing the document
-- instead.
-- Shift+Cmd+E pastes the text selected in a document pane, with the .tsx it
-- comes from and where in the document it starts, into a coding agent's prompt.
-- Shift+Cmd+S, in a document pane, saves its .docx: the first time where the
-- user chooses in the save dialog, then to the same file. Docx: Save As…
-- always asks.
-- Shift+Cmd+N starts a document from a template and opens it.
-- Opening a .docx that changed since it was converted resumes the edits made
-- before, and says so, with how to start over from the new file.
-- rex-docx keeps a converted or new document's .tsx, images and output in a
-- workspace of its own, so neither writes anything into the pane's folder
-- until the user saves it there.

local terminal = "com.superlogical.terminal"
-- The rex-docx this plugin runs: `rex-docx rex install` writes its own path here.
local rex_docx = "rex-docx"

-- The directory of the pane's foreground program, falling back to the
-- directory the shell last reported (as init.lua's pane_dir finds it).
local function pane_dir(block_id)
  local p = rex.block.call(terminal, "process", { block_id = block_id })
  if p and p.foreground and p.foreground.cwd then return p.foreground.cwd end
  local w = rex.block.call(terminal, "pwd", { block_id = block_id })
  if w and w.pwd then
    local dir = w.pwd:gsub("^file://[^/]*", "")
    return (dir:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end))
  end
end

-- Runs rex-docx in `dir` (default wherever Rex runs actions) and returns its
-- stdout and stderr, or raises its error. Actions run with a bare environment, so rex-docx
-- runs in a login shell, which gives it the environment a pane's command gets.
local function run_rex_docx(command, timeout, dir)
  local shell = os.getenv("SHELL") or "/bin/sh"
  local argv = { shell, "-lc", 'exec "$0" "$@"' }
  if dir then argv = { shell, "-lc", 'cd "$0" && exec "$@"', dir } end
  for _, word in ipairs(command) do table.insert(argv, word) end
  local r, err = rex.exec(argv, { timeout = timeout })
  if r == nil then error(err, 0) end
  if not r.ok then error((r.stderr:gsub("%s+$", "")), 0) end
  return r.stdout, r.stderr
end

local function absolute(path, block_id)
  if path:sub(1, 1) == "/" then return path end
  if path:sub(1, 2) == "~/" then return os.getenv("HOME") .. path:sub(2) end
  local dir = block_id and pane_dir(block_id)
  if dir == nil then error("couldn't tell which directory this pane is in; give the full path", 0) end
  return dir .. "/" .. path
end

local function trim(text) return (text:gsub("^%s+", ""):gsub("%s+$", "")) end

-- What rex-docx says about itself on stderr while succeeding, such as a .docx
-- that changed since it was converted: its `rex-docx: ` lines, without that
-- prefix. Every other line names a file, as what a conversion dropped does.
local function warnings(stderr)
  local found = {}
  for line in stderr:gmatch("[^\n]+") do
    local warning = line:match("^rex%-docx: (.*)")
    if warning then table.insert(found, warning) end
  end
  if #found == 0 then return nil end
  return table.concat(found, "\n")
end

-- Shows the document in a pane beside the focused one. `rex-docx open` reuses
-- a pane already showing it, waits for a new one to start, and fails with the
-- pane's own error when it can't. It prints the pane's block, then the .tsx.
local function open_document(path, block_id, focus)
  local command = { rex_docx, "open", path }
  if block_id then
    table.insert(command, "-b")
    table.insert(command, block_id)
  end
  if focus ~= false then table.insert(command, "--focus") end
  local stdout, stderr = run_rex_docx(command, 45)
  local block, tsx = stdout:match("^([^\n]*)\n([^\n]*)")
  return { block_id = trim(block), path = path, tsx = tsx, warning = warnings(stderr) }
end

-- The id of the pick item that asks for a path instead; no path starts with ":".
local TYPE_PATH = ":type a path"

local function tilde(path)
  local home = os.getenv("HOME")
  if home and path:sub(1, #home + 1) == home .. "/" then return "~" .. path:sub(#home + 1) end
  return path
end

local function folder_of(path)
  local dir = path:match("^(.*)/")
  if dir == nil or dir == "" then return "/" end
  return dir
end

local function ask_for_path()
  return rex.ui.input{ title = "Open document", placeholder = "report.docx or report.tsx" }
end

-- Asks which document to open, from what `rex-docx documents` finds for the
-- pane's folder (recent workspaces, then .docx and react-docx .tsx files in and
-- under it), with typing a path as the last choice. When that search fails or
-- finds nothing, it asks for a path straight away, so a document can always be
-- opened. Returns nil when cancelled.
local function choose_document(block_id)
  local dir = (block_id and pane_dir(block_id)) or os.getenv("HOME")
  local ok, found = pcall(run_rex_docx, { rex_docx, "documents", dir }, 15)
  if not ok then return ask_for_path() end
  local items = {}
  for path in found:gmatch("[^\n]+") do
    table.insert(items, { id = path, title = path:match("([^/]+)$"), subtitle = tilde(folder_of(path)), icon = "doc" })
  end
  if #items == 0 then return ask_for_path() end
  table.insert(items, { id = TYPE_PATH, title = "Type a path…", subtitle = "a .docx or .tsx anywhere", icon = "doc" })
  local picked = rex.ui.pick{ title = "Open document", items = items }
  if picked ~= TYPE_PATH then return picked end
  return ask_for_path()
end

rex.action{
  name        = "docx_open",
  title       = "Docx: Open Document…",
  description = "Open a Word document, or the react-docx .tsx made from one, in a live preview pane beside the focused pane.",
  category    = "Docx",
  keywords    = "word docx react-docx document preview",
  args        = { path = "string?", focus = "boolean?" },
  run         = function(ctx, args)
    local input = args.path or choose_document(ctx.block_id)
    if input == nil or input:match("^%s*$") then return end
    local opened = open_document(absolute(trim(input), ctx.block_id), ctx.block_id, args.focus)
    -- Rex has no notice an action can show, so the person who typed the path
    -- reads the warning as a pick with one answer; a caller that passed the
    -- path gets it in the result instead of a question nobody may answer.
    if opened.warning and args.path == nil then
      rex.ui.pick{ title = opened.warning, items = { { id = "ok", title = "OK" } } }
    end
    return opened
  end,
}

rex.action{
  name        = "docx_new",
  title       = "Docx: New Document…",
  description = "Start a document from a template (an invoice, a letter, a résumé…), and open it beside the focused pane.",
  category    = "Docx",
  keywords    = "word docx react-docx document new template invoice letter resume",
  args        = { template = "string?", name = "string?", focus = "boolean?" },
  run         = function(ctx, args)
    local template = args.template
    if template == nil then
      local items = {}
      for name in run_rex_docx({ rex_docx, "templates" }, 15):gmatch("[^\n]+") do
        table.insert(items, { id = name, title = name, icon = "doc" })
      end
      template = rex.ui.pick{ title = "New document from", items = items }
      if template == nil then return end
    end
    local name = args.name or rex.ui.input{ title = "Name the new document", placeholder = template }
    if name == nil then return end
    if name:match("^%s*$") then name = template end

    -- rex-docx new records the folder it runs in, where the first save offers
    -- to put the document.
    local dir = (ctx.block_id and pane_dir(ctx.block_id)) or os.getenv("HOME")
    local path = trim(run_rex_docx({ rex_docx, "new", template, trim(name) }, 15, dir))
    return open_document(path, ctx.block_id, args.focus)
  end,
}

-- The save dialog waits for the person, so a save may take as long as they do.
local SAVE_TIMEOUT = 3600

-- Saves the document in the pane, asking where through the save dialog over
-- it when `ask` is set or it has not been saved before. Returns where it was
-- saved, or nil when the person cancelled.
local function save_document(block_id, ask)
  if block_id == nil then error("focus a document pane first", 0) end
  local command = { rex_docx, "save", "-b", block_id }
  if ask then table.insert(command, "--ask") end
  local path = trim(run_rex_docx(command, SAVE_TIMEOUT))
  if path == "" then return nil end
  return { path = path }
end

rex.action{
  name        = "docx_save",
  title       = "Docx: Save",
  description = "Save the focused document pane's .docx: the first time to where you choose in the save dialog, then to the same file.",
  category    = "Docx",
  keywords    = "word docx react-docx save export",
  run         = function(ctx) return save_document(ctx.block_id, false) end,
}

rex.action{
  name        = "docx_save_as",
  title       = "Docx: Save As…",
  description = "Save the focused document pane's .docx to where you choose in the save dialog, and keep saving there.",
  category    = "Docx",
  keywords    = "word docx react-docx save as export copy",
  run         = function(ctx) return save_document(ctx.block_id, true) end,
}

-- Sending a selection to a coding agent ------------------------------------

-- Programs that count as a coding agent, by the name they were started as.
local agents = { claude = true, codex = true, gemini = true, opencode = true, aider = true }

local function program(block_id)
  local p = rex.block.call(terminal, "process", { block_id = block_id })
  local argv0 = p and p.foreground and p.foreground.argv0
  return argv0 and argv0:match("([^/]+)$")
end

-- The agent pane to paste into: the only agent in the session, or the one
-- picked from every other pane, agents listed first.
local function choose_agent(document_id)
  local view, err = rex.session.view{}
  if err ~= nil then error(err, 0) end
  local found, others = {}, {}
  for _, window in ipairs(view.windows or {}) do
    for _, layer in ipairs(window.layers or {}) do
      for _, block in ipairs(layer.blocks or {}) do
        if block.block_id ~= document_id and block.creator_name == terminal then
          local name = program(block.block_id) or "?"
          local item = { id = block.block_id, title = name, subtitle = block.label, icon = "terminal" }
          table.insert(agents[name] and found or others, item)
        end
      end
    end
  end
  if #found == 1 then return found[1].id end
  for _, item in ipairs(others) do table.insert(found, item) end
  return rex.ui.pick{ title = "Send to which pane?", items = found }
end

local function accepts_paste(block_id)
  local modes = rex.block.call(terminal, "modes", { block_id = block_id })
  for _, mode in ipairs(modes and modes.modes or {}) do
    if mode.name == "bracketed_paste" then return mode.set end
  end
  return false
end

-- `rex-docx quote` writes the message, with control characters already
-- stripped from the document's text, so it cannot end the paste early.
local function selection_message(block_id)
  return run_rex_docx({ rex_docx, "quote", "-b", block_id }, 15)
end

rex.action{
  name        = "docx_send",
  title       = "Docx: Send Selection to Agent",
  description = "Paste the text selected in the focused document pane, with its .tsx and where in the document it starts, into a coding agent's prompt.",
  category    = "Docx",
  keywords    = "word docx react-docx agent claude codex selection quote context",
  args        = { target = "string?" },
  run         = function(ctx, args)
    if ctx.block_id == nil then error("focus a document pane first", 0) end
    local message = selection_message(ctx.block_id)
    local target = args.target or choose_agent(ctx.block_id)
    if target == nil then return end
    if not accepts_paste(target) then error("that pane doesn't accept pasted text", 0) end

    local _, err = rex.block.call(terminal, "write", {
      block_id = target,
      data     = "\27[200~" .. message .. "\27[201~",
    })
    if err ~= nil then error(err, 0) end
    rex.session.focus_block{ block_id = target }
    return { block_id = target }
  end,
}

rex.bind("shift+cmd+d", "docx_open")
rex.bind("shift+cmd+e", "docx_send")
rex.bind("shift+cmd+s", "docx_save")
rex.bind("shift+cmd+n", "docx_new")
