import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { rexDocx, tempDirectory } from "./support/files.ts";

const PLUGIN_SOURCE = fileURLToPath(new URL("../rex/docx.lua", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/rex-docx", import.meta.url));

const BLOCK = `-- BEGIN rex-docx: Word document panes (Shift+Cmd+D, N, S, E). \`rex-docx rex uninstall\` removes this block.
require("rex-docx")
-- END rex-docx
`;

const USER_CONFIG = `-- My Rex config.
rex.bind("cmd+shift+o", "open_pr")
`;

/** A `rex` that records each call's arguments, one line per call. Its `config check` reports an error,
 *  as Rex does, when the test says it fails, or when the config still requires "docx" and there is no
 *  docx.lua beside it. */
const FAKE_REX = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_REX_LOG"
case "$1 $2" in
  "config check")
    if [ -n "$FAKE_REX_CHECK_FAILS" ]; then
      echo '{"path": "x", "diagnostics": [{"severity": "error", "source": "init.lua:3", "message": "attempt to call a nil value"}]}'
      echo 'Error: the configuration has errors' >&2
      exit 1
    fi
    docx="$(dirname "$4")/docx.lua"
    if grep -q "require.*[\\"']docx[\\"']" "$4" && [ ! -L "$docx" ] && [ ! -e "$docx" ]; then
      echo '{"path": "x", "diagnostics": [{"severity": "error", "source": "init.lua:1", "message": "module docx not found"}]}'
      echo 'Error: the configuration has errors' >&2
      exit 1
    fi
    echo '{"path": "x", "diagnostics": []}' ;;
  "config reload") echo 'generation: 2' ;;
esac
`;

type Rex = {
  readonly config: string;
  readonly plugin: string;
  readonly env: NodeJS.ProcessEnv;
  /** The `rex` calls made so far, one argument list per line. */
  readonly calls: () => string[];
};

/** A temp Rex config directory, holding `init.lua` when `config` is given, and a fake `rex` on PATH. */
function rexWith(config: string | null, { checkFails = false } = {}): Rex {
  const directory = join(tempDirectory(), "rex");
  mkdirSync(directory);
  const configPath = join(directory, "init.lua");
  if (config !== null) writeFileSync(configPath, config);
  const bin = tempDirectory();
  writeFileSync(join(bin, "rex"), FAKE_REX);
  chmodSync(join(bin, "rex"), 0o755);
  const log = join(bin, "calls.log");
  const home = tempDirectory();
  return {
    config: configPath,
    plugin: join(directory, "rex-docx.lua"),
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      REX_CONFIG: configPath,
      FAKE_REX_LOG: log,
      FAKE_REX_CHECK_FAILS: checkFails ? "1" : "",
    },
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []),
  };
}

function rexCommand(action: string, rex: Rex) {
  return rexDocx(["rex", action], tempDirectory(), rex.env);
}

/** The plugin as install should write it: the source, running the rex-docx that installed it. */
function pluginRunning(program: string): string {
  return readFileSync(PLUGIN_SOURCE, "utf8").replace('local rex_docx = "rex-docx"', `local rex_docx = "${program}"`);
}

/** The old install.sh's docx.lua, a symlink into a checkout. */
function oldLink(rex: Rex): string {
  const link = join(rex.config, "..", "docx.lua");
  symlinkSync("/Users/someone/rex-docx/rex/docx.lua", link);
  return link;
}

describe("rex-docx rex install", () => {
  it("writes the plugin, running this rex-docx, and a block that loads it; then checks and reloads", async () => {
    const rex = rexWith(null);

    const result = await rexCommand("install", rex);

    expect(result).toEqual({
      code: 0,
      stdout: `wrote ${rex.plugin}\nadded the rex-docx block to ${rex.config}\nreloaded the Rex config\n`,
      stderr: "",
    });
    expect(readFileSync(rex.config, "utf8")).toBe(BLOCK);
    expect(readFileSync(rex.plugin, "utf8")).toBe(pluginRunning(BIN));
    expect(readFileSync(rex.plugin, "utf8")).toContain('rex.bind("shift+cmd+d", "docx_open")');
    expect(rex.calls()).toEqual([`config check --json ${rex.config}`, "config reload"]);
  });

  it("adds the block after what the config already holds, leaving that alone", async () => {
    const rex = rexWith(USER_CONFIG);

    await rexCommand("install", rex);

    expect(readFileSync(rex.config, "utf8")).toBe(`${USER_CONFIG}\n${BLOCK}`);
  });

  it("changes nothing on a second run, and asks Rex for nothing", async () => {
    const rex = rexWith(USER_CONFIG);
    await rexCommand("install", rex);
    const first = { config: readFileSync(rex.config, "utf8"), plugin: readFileSync(rex.plugin, "utf8") };

    const result = await rexCommand("install", rex);

    expect(result).toEqual({ code: 0, stdout: `${rex.config} already loads ${rex.plugin}\n`, stderr: "" });
    expect({ config: readFileSync(rex.config, "utf8"), plugin: readFileSync(rex.plugin, "utf8") }).toEqual(first);
    expect(rex.calls()).toEqual([`config check --json ${rex.config}`, "config reload"]);
  });

  it("puts the config back byte for byte, and fails with Rex's message, when the check finds errors", async () => {
    const original = `${USER_CONFIG}\n-- Word document panes (Shift+Cmd+D).\nrequire("docx")`;
    const rex = rexWith(original, { checkFails: true });
    const link = oldLink(rex);

    const result = await rexCommand("install", rex);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      `rex-docx: rex config check: init.lua:3: attempt to call a nil value\nput ${rex.config} and ${rex.plugin} back as they were\n`,
    );
    expect(readFileSync(rex.config, "utf8")).toBe(original);
    expect(existsSync(rex.plugin)).toBe(false);
    expect(readlinkSync(link)).toBe("/Users/someone/rex-docx/rex/docx.lua");
    expect(rex.calls()).toEqual([`config check --json ${rex.config}`]);
  });

  it("puts back an older plugin file it had replaced when the check finds errors", async () => {
    const rex = rexWith(USER_CONFIG, { checkFails: true });
    writeFileSync(rex.plugin, "-- an older plugin\n");

    await rexCommand("install", rex);

    expect(readFileSync(rex.plugin, "utf8")).toBe("-- an older plugin\n");
  });

  it("replaces the old require(\"docx\") with the block, and removes the old docx.lua link", async () => {
    const rex = rexWith(`${USER_CONFIG}\n-- Word document panes (Shift+Cmd+D).\nrequire("docx")\n\nrex.bind("cmd+j", "jump")\n`);
    const link = oldLink(rex);

    const result = await rexCommand("install", rex);

    expect(result.stdout).toBe(
      `wrote ${rex.plugin}\n` +
        `replaced require("docx") with the rex-docx block in ${rex.config}\n` +
        `removed ${link}, the old link to /Users/someone/rex-docx/rex/docx.lua\n` +
        "reloaded the Rex config\n",
    );
    expect(readFileSync(rex.config, "utf8")).toBe(`${USER_CONFIG}\n${BLOCK}\nrex.bind("cmd+j", "jump")\n`);
    expect(lstatExists(link)).toBe(false);
  });

  it("checks the config without the old docx.lua link, and puts the link back when a require of docx is left", async () => {
    const original = `${USER_CONFIG}\nrequire "docx"\n`;
    const rex = rexWith(original);
    const link = oldLink(rex);

    const result = await rexCommand("install", rex);

    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      `rex-docx: rex config check: init.lua:1: module docx not found\nput ${rex.config} and ${rex.plugin} back as they were\n`,
    );
    expect(readFileSync(rex.config, "utf8")).toBe(original);
    expect(existsSync(rex.plugin)).toBe(false);
    expect(readlinkSync(link)).toBe("/Users/someone/rex-docx/rex/docx.lua");
    expect(rex.calls()).toEqual([`config check --json ${rex.config}`]);
  });

  it("leaves alone a docx.lua that is not the old link into a checkout", async () => {
    const rex = rexWith(USER_CONFIG);
    const own = join(rex.config, "..", "docx.lua");
    writeFileSync(own, "-- my own docx helpers\n");

    await rexCommand("install", rex);

    expect(readFileSync(own, "utf8")).toBe("-- my own docx helpers\n");
  });

  it("replaces an older plugin file", async () => {
    const rex = rexWith(USER_CONFIG);
    writeFileSync(rex.plugin, "-- an older plugin\n");

    const result = await rexCommand("install", rex);

    expect(result.stdout).toStartWith(`updated ${rex.plugin}\n`);
    expect(readFileSync(rex.plugin, "utf8")).toBe(pluginRunning(BIN));
  });

  it("uses $XDG_CONFIG_HOME/rex/init.lua when REX_CONFIG is not set", async () => {
    const rex = rexWith(null);
    const config = join(rex.env.XDG_CONFIG_HOME ?? "", "rex", "init.lua");

    const result = await rexDocx(["rex", "install"], tempDirectory(), { ...rex.env, REX_CONFIG: "" });

    expect(result.code).toBe(0);
    expect(readFileSync(config, "utf8")).toBe(BLOCK);
    expect(existsSync(join(config, "..", "rex-docx.lua"))).toBe(true);
  });
});

describe("rex-docx rex uninstall", () => {
  it("removes the block and the plugin, and reloads", async () => {
    const rex = rexWith(USER_CONFIG);
    await rexCommand("install", rex);

    const result = await rexCommand("uninstall", rex);

    expect(result).toEqual({
      code: 0,
      stdout: `removed the rex-docx block from ${rex.config}\nremoved ${rex.plugin}\nreloaded the Rex config\n`,
      stderr: "",
    });
    expect(readFileSync(rex.config, "utf8")).toBe(USER_CONFIG);
    expect(existsSync(rex.plugin)).toBe(false);
    expect(rex.calls().at(-1)).toBe("config reload");
  });

  it("says so, and asks Rex for nothing, when rex-docx is not installed", async () => {
    const rex = rexWith(USER_CONFIG);

    const result = await rexCommand("uninstall", rex);

    expect(result).toEqual({ code: 0, stdout: `${rex.config} does not load rex-docx\n`, stderr: "" });
    expect(rex.calls()).toEqual([]);
  });
});

describe("rex-docx rex", () => {
  it("exits 2 without install or uninstall", async () => {
    const result = await rexDocx(["rex"], tempDirectory());

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: missing install or uninstall\n/);
  });
});

function lstatExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}
