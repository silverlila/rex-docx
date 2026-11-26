/** `bun run release`: what a release uploads, in dist/release/. For each Mac chip, an archive
 *  rex-docx-<version>-darwin-<arch>.tar.xz holding that chip's `rex-docx` and a README.md;
 *  SHA256SUMS, in `shasum -a 256` format; install.sh, the installer; and rex-docx.rb, a Homebrew
 *  formula for a tap. The repository both name is package.json's `repository`. The preview window's
 *  program is built for both chips into one universal binary, which both builds of rex-docx carry.
 *  Prints the path of each file it writes. */

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packageRepository, packageVersion } from "../src/embedded.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SWIFT_SOURCE = join(ROOT, "webkit", "preview.swift");
/** Where src/preview-window.ts imports the preview window's program from. */
const PREVIEW = join(ROOT, "dist", "rex-docx-preview.bin");
const RELEASE = join(ROOT, "dist", "release");
/** The installer, with `__REPOSITORY__` where the repository goes. */
const INSTALLER = join(ROOT, "scripts", "install.sh");

/** Each chip a release is built for: its name in an archive's file name and README, the targets
 *  Bun and Swift build for it, and the block a Homebrew formula declares its archive in. */
const CHIPS = [
  { arch: "arm64", name: "Apple Silicon", bun: "bun-darwin-arm64", swift: "arm64-apple-macos13.0", brew: "on_arm" },
  { arch: "x64", name: "Intel", bun: "bun-darwin-x64", swift: "x86_64-apple-macos13.0", brew: "on_intel" },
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

/** The archive's SHA-256 checksum, in hex. */
function checksum(archive: string): string {
  return createHash("sha256").update(readFileSync(archive)).digest("hex");
}

/** The installer, set to download from `repository`. */
function installer(repository: string): string {
  const template = readFileSync(INSTALLER, "utf8");
  if (!template.includes("__REPOSITORY__")) throw new Error(`${INSTALLER} has no __REPOSITORY__ to replace`);
  return template.replace("__REPOSITORY__", repository);
}

/** The chip's archive in `archives`, found by the chip's suffix in its file name. */
function archiveFor(chip: Chip, archives: readonly string[]): string {
  const archive = archives.find((path) => path.endsWith(`-darwin-${chip.arch}.tar.xz`));
  if (archive === undefined) throw new Error(`no archive for ${chip.name} Macs in ${archives.join(", ")}`);
  return archive;
}

/** A Homebrew formula installing the release's archive for the Mac's chip. */
function formula({ version, repository, archives }: { readonly version: string; readonly repository: string; readonly archives: readonly string[] }): string {
  const download = `https://github.com/${repository}/releases/download/v${version}`;
  const sources = CHIPS.map((chip) => {
    const archive = archiveFor(chip, archives);
    return `  ${chip.brew} do\n    url "${download}/${basename(archive)}"\n    sha256 "${checksum(archive)}"\n  end\n`;
  });
  return `class RexDocx < Formula
  desc "Word documents in a Rex pane, written as react-docx JSX and edited by the agent"
  homepage "https://github.com/${repository}"
  version "${version}"

  depends_on :macos

${sources.join("\n")}
  def install
    bin.install "rex-docx"
  end

  def caveats
    <<~EOS
      Set up rex-docx's keys in Rex and teach your coding agents to use it:
        rex-docx rex install
        rex-docx agent setup
      Run \`rex-docx rex install\` again after each upgrade, so Rex runs the new rex-docx.
    EOS
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/rex-docx --version").strip
  end
end
`;
}

/** Writes what a release uploads beside its `archives`, all in `release`: SHA256SUMS, install.sh
 *  set to download from `repository`, and rex-docx.rb. Returns the paths it wrote. */
export function writeReleaseFiles({ release, version, repository, archives }: {
  readonly release: string;
  readonly version: string;
  readonly repository: string;
  readonly archives: readonly string[];
}): string[] {
  const files = {
    sums: join(release, "SHA256SUMS"),
    installer: join(release, "install.sh"),
    formula: join(release, "rex-docx.rb"),
  };
  writeFileSync(files.sums, archives.map((archive) => `${checksum(archive)}  ${basename(archive)}\n`).join(""));
  writeFileSync(files.installer, installer(repository));
  writeFileSync(files.formula, formula({ version, repository, archives }));
  return Object.values(files);
}

function release(): void {
  const version = packageVersion();
  const repository = packageRepository();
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
    const files = writeReleaseFiles({ release: RELEASE, version, repository, archives });
    console.log([...archives, ...files].join("\n"));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) release();
