-- Word documents in a Rex pane. Shift+Cmd+D asks for a .docx (or the react-docx
-- .tsx made from one) and opens a live preview of it in a pane beside the
-- focused pane. The pane runs `rex-docx pane FILE`: a preview server, and
-- Ladybird's terminal mode drawing the page. `rex-docx open FILE` uses the same
-- action, after looking for a pane that already shows the document.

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

    local pane, err = rex.session.new_split{
      anchor_id = ctx.block_id,
      direction = "horizontal",
      side      = "after",
      focus     = args.focus ~= false,
      layout    = rex.layout.block{
        flavor  = terminal .. ".shell",
        label   = path:match("([^/]+)$"),
        options = { command = { rex_docx, "pane", path } },
      },
    }
    if err ~= nil then error(err, 0) end
    return { block_id = pane.block_ids[1], path = path }
  end,
}

rex.bind("shift+cmd+d", "docx_open")
