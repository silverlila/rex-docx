/** `bun run release`: what a release uploads, in dist/release/. For each Mac chip, an archive
 *  rex-docx-<version>-darwin-<arch>.tar.xz holding that chip's `rex-docx` and a README.md; and
 *  SHA256SUMS, in `shasum -a 256` format. The preview window's program is built for both chips into one
 *  universal binary, which both builds of rex-docx carry. Prints the path of each file it writes. */

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packageVersion } from "../src/embedded.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SWIFT_SOURCE = join(ROOT, "webkit", "preview.swift");
/** Where src/preview-window.ts imports the preview window's program from. */
const PREVIEW = join(ROOT, "dist", "rex-docx-preview.bin");
const RELEASE = join(ROOT, "dist", "release");

/** Each chip a release is built for: its name in an archive's file name and README, and the targets
 *  Bun and Swift build for it. */
const CHIPS = [
  { arch: "arm64", name: "Apple Silicon", bun: "bun-darwin-arm64", swift: "arm64-apple-macos13.0" },
  { arch: "x64", name: "Intel", bun: "bun-darwin-x64", swift: "x86_64-apple-macos13.0" },
] as const;

type Chip = (typeof CHIPS)[number];

/** Runs a command in the repository, failing with its output when it fails. */
function run(command: readonly string[]): void {
  const result = Bun.spawnSync([...command], { cwd: ROOT });
  if (!result.success) {
    throw new Error(`${command.join(" ")} failed:\n${result.stdout.toString()}${result.stderr.toString()}`);
  }
}

/** Compiles the preview window for each chip and joins them into one universal binary at PREVIEW. */
function buildPreviewWindow(work: string): void {
  const programs = CHIPS.map((chip) => {
    const program = join(work, `rex-docx-preview-${chip.arch}`);
    run(["xcrun", "swiftc", "-O", "-swift-version", "5", "-target", chip.swift, SWIFT_SOURCE, "-o", program]);
    return program;
  });
  run(["lipo", "-create", ...programs, "-output", PREVIEW]);
}

/** Compiles rex-docx for the chip to `out`, carrying the preview window built last. */
function buildRexDocx(chip: Chip, out: string): void {
  run([process.execPath, "build", "--compile", `--target=${chip.bun}`, "--splitting", "--minify", "src/main.ts", "src/load-worker.ts", "--outfile", out]);
}

/** Leaf's MIT notice, from the comment at the top of webkit/preview.swift, without the comment marks. */
function leafNotice(): string {
  const comment = /^\/\/ {3}MIT License\n(?:\/\/(?: {3}.*)?\n)*/m.exec(readFileSync(SWIFT_SOURCE, "utf8"));
  if (comment === null) throw new Error(`${SWIFT_SOURCE} has no MIT License in its opening comment`);
  return comment[0].replace(/^\/\/(?: {3})?/gm, "").trim();
}

/** The README an archive carries: how to install, then credits with leaf's notice in full. */
function readme(version: string, chip: Chip): string {
  return `# rex-docx ${version}

Word documents in a [Rex](https://www.superlogical.com/rex/) pane, edited by a coding agent.

This is rex-docx for ${chip.name} Macs, on macOS 13 or later: one program, \`rex-docx\`, with
everything it needs inside it.

## Install

1. Put \`rex-docx\` in a directory on your \`PATH\`, such as \`~/.local/bin\`:

   \`\`\`sh
   mkdir -p ~/.local/bin
   mv rex-docx ~/.local/bin/
   \`\`\`

2. Set up its keys in Rex, Shift+Cmd+D/N/S/E. The plugin runs the \`rex-docx\` that installed it, so
   run this after moving it:

   \`\`\`sh
   rex-docx rex install
   \`\`\`

3. Teach your coding agents (Claude Code, Codex) to use it:

   \`\`\`sh
   rex-docx agent setup
   \`\`\`

\`rex-docx --help\` lists the commands.

## Credits

rex-docx's preview window is adapted from leaf's WebKit pane
(https://github.com/DeepanshuMishraa/leaf), under this license:

${leafNotice()}
`;
}

/** The archive's SHA256SUMS line, as `shasum -a 256` prints it. */
function checksumLine(archive: string): string {
  return `${createHash("sha256").update(readFileSync(archive)).digest("hex")}  ${basename(archive)}\n`;
}

function release(): void {
  const version = packageVersion();
  const work = mkdtempSync(join(tmpdir(), "rex-docx-release-"));
  try {
    rmSync(RELEASE, { recursive: true, force: true });
    mkdirSync(RELEASE, { recursive: true });
    buildPreviewWindow(work);
    const archives = CHIPS.map((chip) => {
      const contents = join(work, chip.arch);
      mkdirSync(contents);
      buildRexDocx(chip, join(contents, "rex-docx"));
      writeFileSync(join(contents, "README.md"), readme(version, chip));
      const archive = join(RELEASE, `rex-docx-${version}-darwin-${chip.arch}.tar.xz`);
      run(["tar", "--no-mac-metadata", "-cJf", archive, "-C", contents, "rex-docx", "README.md"]);
      return archive;
    });
    const sums = join(RELEASE, "SHA256SUMS");
    writeFileSync(sums, archives.map(checksumLine).join(""));
    console.log([...archives, sums].join("\n"));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

release();
