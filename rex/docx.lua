-- Word documents in a Rex pane. Shift+Cmd+D asks for a .docx (or the react-docx
-- .tsx made from one) and opens a live preview of it in a pane beside the
-- focused pane. The pane runs `rex-docx pane FILE`: a preview server, and
-- Ladybird's terminal mode drawing the page. The action runs `rex-docx open`,
-- which focuses a pane already showing the document instead.
-- Shift+Cmd+E pastes the text selected in a document pane, with the .tsx it
-- comes from and where in the document it starts, into a coding agent's prompt.

local terminal = "com.superlogical.terminal"
local rex_docx = os.getenv("HOME") .. "/.local/bin/rex-docx"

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

-- Runs rex-docx and returns its stdout, or raises its error. Actions run with
-- a PATH that has no node on it, so rex-docx runs in a login shell, which
-- gives it the environment a pane's command gets.
local function run_rex_docx(command, timeout)
  local shell = os.getenv("SHELL") or "/bin/sh"
  local argv = { shell, "-lc", 'exec "$0" "$@"' }
  for _, word in ipairs(command) do table.insert(argv, word) end
  local r, err = rex.exec(argv, { timeout = timeout })
  if r == nil then error(err, 0) end
  if not r.ok then error((r.stderr:gsub("%s+$", "")), 0) end
  return r.stdout
end

local function absolute(path, block_id)
  if path:sub(1, 1) == "/" then return path end
  if path:sub(1, 2) == "~/" then return os.getenv("HOME") .. path:sub(2) end
  local dir = block_id and pane_dir(block_id)
  if dir == nil then error("couldn't tell which directory this pane is in; give the full path", 0) end
  return dir .. "/" .. path
end

rex.action{
  name        = "docx_open",
  title       = "Docx: Open Document…",
  description = "Open a Word document, or the react-docx .tsx made from one, in a live preview pane beside the focused pane.",
  category    = "Docx",
  keywords    = "word docx react-docx document preview",
  args        = { path = "string?", focus = "boolean?" },
  run         = function(ctx, args)
    local input = args.path or rex.ui.input{ title = "Open document", placeholder = "report.docx or report.tsx" }
    if input == nil or input:match("^%s*$") then return end
    local path = absolute(input:match("^%s*(.-)%s*$"), ctx.block_id)

    -- `rex-docx open` reuses a pane already showing the document, waits for a
    -- new one to start, and fails with the pane's own error when it can't.
    local command = { rex_docx, "open", path }
    if ctx.block_id then
      table.insert(command, "-b")
      table.insert(command, ctx.block_id)
    end
    if args.focus ~= false then table.insert(command, "--focus") end
    local block_id = run_rex_docx(command, 45)
    return { block_id = (block_id:gsub("%s+$", "")), path = path }
  end,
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
