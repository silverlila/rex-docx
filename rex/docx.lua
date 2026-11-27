-- Word documents in Rex panes: the actions rex-docx adds to Rex's command palette, as "Docx: …".
--
-- It binds no keys, since Rex hosts other apps and ships with its own; a document pane's window has
-- its own keys for saving and sending a selection. To give an action a key, bind it in init.lua:
-- rex.bind("ctrl+cmd+d", "docx_open").
--
-- Rex runs actions with a bare environment, so rex-docx runs in a login shell, which gives it the
-- environment a pane's command gets. Rex has no notice an action can show, so a warning the person
-- must see is shown as a one-item pick.

local terminal = "com.superlogical.terminal"
local rex_docx = "rex-docx"

local function pane_dir(block_id)
  local p = rex.block.call(terminal, "process", { block_id = block_id })
  if p and p.foreground and p.foreground.cwd then return p.foreground.cwd end
  local w = rex.block.call(terminal, "pwd", { block_id = block_id })
  if w and w.pwd then
    local dir = w.pwd:gsub("^file://[^/]*", "")
    return (dir:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end))
  end
end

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

local function pane_dir_or_home(block_id)
  return (block_id and pane_dir(block_id)) or os.getenv("HOME")
end

local function absolute(path, block_id)
  if path:sub(1, 1) == "/" then return path end
  if path:sub(1, 2) == "~/" then return os.getenv("HOME") .. path:sub(2) end
  local dir = block_id and pane_dir(block_id)
  if dir == nil then error("couldn't tell which directory this pane is in; give the full path", 0) end
  return dir .. "/" .. path
end

local function trim(text) return (text:gsub("^%s+", ""):gsub("%s+$", "")) end

local function warnings(stderr)
  local found = {}
  for line in stderr:gmatch("[^\n]+") do
    local warning = line:match("^rex%-docx: (.*)")
    if warning then table.insert(found, warning) end
  end
  if #found == 0 then return nil end
  return table.concat(found, "\n")
end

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

local function choose_document(block_id)
  local dir = pane_dir_or_home(block_id)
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

    local dir = pane_dir_or_home(ctx.block_id)
    local path = trim(run_rex_docx({ rex_docx, "new", template, trim(name) }, 15, dir))
    return open_document(path, ctx.block_id, args.focus)
  end,
}

local SAVE_TIMEOUT = 3600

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


local agents = { claude = true, codex = true, gemini = true, opencode = true, aider = true }

local function program(block_id)
  local p = rex.block.call(terminal, "process", { block_id = block_id })
  local argv0 = p and p.foreground and p.foreground.argv0
  return argv0 and argv0:match("([^/]+)$")
end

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

