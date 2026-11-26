/** `rex-docx upgrade`: replaces an installed release of rex-docx with the newest one, as install.sh
 *  installs it, from the same release files: SHA256SUMS names each chip's archive, and so the newest
 *  version, and holds the checksum the archive must match before anything is replaced. */

import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

/** A Mac chip, as release archives name it. */
export type Arch = "arm64" | "x64";

/** The owner package.json's `repository` has until a real one is set before the first release. */
const PLACEHOLDER_OWNER = "OWNER";

/** Where releases are downloaded from: REX_DOCX_RELEASES_URL, as for install.sh, or else the GitHub
 *  releases of `repository` (`OWNER/REPO`), which must not be the placeholder. */
export function releasesUrl({ repository, env }: { readonly repository: string; readonly env: NodeJS.ProcessEnv }): string {
  if (env.REX_DOCX_RELEASES_URL) return env.REX_DOCX_RELEASES_URL;
  if (repository.split("/")[0] === PLACEHOLDER_OWNER) {
    throw new Error(
      `this rex-docx was built for the placeholder repository ${repository}, which has no releases; ` +
        "set `repository` in package.json and build again, or install a published release",
    );
  }
  return `https://github.com/${repository}/releases`;
}

/** This Mac's chip. An Apple Silicon Mac gets arm64 even when rex-docx runs under Rosetta. */
export function thisChip(): Arch {
  const result = Bun.spawnSync(["/usr/sbin/sysctl", "-n", "hw.optional.arm64"]);
  return result.success && result.stdout.toString().trim() === "1" ? "arm64" : "x64";
}

/** Fetches `url`, failing with the URL when it cannot. */
async function download(url: string): Promise<Response> {
  const response = await fetch(url).catch((error: unknown) => {
    throw new Error(`could not download ${url}: ${error instanceof Error ? error.message : String(error)}`);
  });
  if (!response.ok) throw new Error(`could not download ${url} (${response.status} ${response.statusText})`);
  return response;
}

type Archive = { readonly name: string; readonly version: string; readonly checksum: string };

/** The chip's archive in SHA256SUMS, whose name, rex-docx-<version>-darwin-<arch>.tar.xz, gives the
 *  release's version. */
function archiveIn({ sums, arch, url }: { readonly sums: string; readonly arch: Arch; readonly url: string }): Archive {
  const prefix = "rex-docx-";
  const suffix = `-darwin-${arch}.tar.xz`;
  for (const line of sums.split("\n")) {
    const [checksum, name] = line.split("  ");
    if (checksum !== undefined && name !== undefined && name.startsWith(prefix) && name.endsWith(suffix)) {
      return { name, version: name.slice(prefix.length, -suffix.length), checksum };
    }
  }
  throw new Error(`${url} lists no archive for ${arch} Macs`);
}

/** A version's numbers: 0.10.2 is [0, 10, 2]. */
function versionNumbers(version: string): number[] {
  if (!/^\d+(\.\d+)*$/.test(version)) throw new Error(`cannot compare the version ${version}`);
  return version.split(".").map(Number);
}

/** Whether version `a` comes after version `b`. */
function isNewer(a: string, b: string): boolean {
  const [left, right] = [versionNumbers(a), versionNumbers(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** Runs a command, failing with its stderr when it fails, and returns its stdout. */
function run(command: readonly string[], failure: string): string {
  const result = Bun.spawnSync([...command], { stderr: "pipe" });
  if (!result.success) throw new Error(`${failure}:\n${result.stderr.toString().trimEnd()}`);
  return result.stdout.toString();
}

/** Unpacks the archive's rex-docx into `work` and returns its path, once it runs and says it is
 *  `version`. */
function unpack({ archive, version, work }: { readonly archive: string; readonly version: string; readonly work: string }): string {
  const name = basename(archive);
  const unchanged = "rex-docx was not changed";
  run(["tar", "-xJf", archive, "-C", work, "rex-docx"], `could not unpack rex-docx from ${name}; ${unchanged}`);
  const program = join(work, "rex-docx");
  const says = run([program, "--version"], `the rex-docx in ${name} does not run; ${unchanged}`).trim();
  if (says !== version) throw new Error(`the rex-docx in ${name} says it is ${says}, not ${version}; ${unchanged}`);
  return program;
}

/** Puts `program` in place of `installed` with one rename, so `installed` is never half written. */
function replace({ installed, program }: { readonly installed: string; readonly program: string }): void {
  const next = `${installed}.new`;
  try {
    copyFileSync(program, next);
    chmodSync(next, 0o755);
    renameSync(next, installed);
  } catch (error) {
    rmSync(next, { force: true });
    throw new Error(`could not replace ${installed}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Replaces `program`, the installed rex-docx at `current`, with the newest release from `releases`
 *  for `arch`, once its archive matches its checksum and its rex-docx runs, then runs the new
 *  rex-docx's `rex install` so the Rex plugin runs it. Returns what it did, one line each: the
 *  version it moved to and what `rex install` changed, or that `current` is already the newest. A
 *  rex-docx installed by Homebrew is refused, since `brew upgrade` owns it. */
export async function upgrade({ program, current, releases, arch }: {
  readonly program: string;
  readonly current: string;
  readonly releases: string;
  readonly arch: Arch;
}): Promise<string[]> {
  const installed = realpathSync(program);
  if (installed.includes("/Cellar/")) {
    throw new Error(`${installed} was installed by Homebrew; run \`brew upgrade rex-docx\`, then \`rex-docx rex install\``);
  }
  const sumsUrl = `${releases}/latest/download/SHA256SUMS`;
  const archive = archiveIn({ sums: await (await download(sumsUrl)).text(), arch, url: sumsUrl });
  if (!isNewer(archive.version, current)) {
    return [`rex-docx ${current} is already the newest; the latest release is ${archive.version}`];
  }
  const bytes = new Uint8Array(await (await download(`${releases}/download/v${archive.version}/${archive.name}`)).arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== archive.checksum) {
    throw new Error(`${archive.name} does not match its checksum in SHA256SUMS; rex-docx was not changed`);
  }
  const work = mkdtempSync(join(tmpdir(), "rex-docx-upgrade-"));
  try {
    const path = join(work, archive.name);
    writeFileSync(path, bytes);
    replace({ installed, program: unpack({ archive: path, version: archive.version, work }) });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const changes = run(
    [installed, "rex", "install"],
    `rex-docx was upgraded to ${archive.version}, but \`rex-docx rex install\` failed; run it again once this is fixed`,
  );
  return [`upgraded rex-docx ${current} to ${archive.version}`, ...changes.trimEnd().split("\n").filter((line) => line !== "")];
}
