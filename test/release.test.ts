import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { writeReleaseFiles } from "../scripts/release.ts";
import { tempDirectory } from "./support/files.ts";

const VERSION = "0.1.0";
const REPOSITORY = "OWNER/rex-docx";

/** A stand-in for a chip's rex-docx: prints the version, and records every other command it is
 *  given, with its chip, in $HOME/commands. */
function standInProgram(arch: string): string {
  return `#!/bin/sh
if [ "$1" = --version ]; then echo ${VERSION}; exit 0; fi
echo "${arch} $*" >> "$HOME/commands"
`;
}

/** A release as `bun run release` lays it out, holding stand-ins for the two builds of rex-docx. */
function standInRelease(): string {
  const release = tempDirectory();
  const archives = ["arm64", "x64"].map((arch) => {
    const contents = tempDirectory();
    writeFileSync(join(contents, "rex-docx"), standInProgram(arch));
    chmodSync(join(contents, "rex-docx"), 0o755);
    const archive = join(release, `rex-docx-${VERSION}-darwin-${arch}.tar.xz`);
    const tar = Bun.spawnSync(["tar", "-cJf", archive, "-C", contents, "rex-docx"]);
    if (!tar.success) throw new Error(`tar failed: ${tar.stderr.toString()}`);
    return archive;
  });
  writeReleaseFiles({ release, version: VERSION, repository: REPOSITORY, archives });
  return release;
}

/** Serves `release`, as version VERSION, as GitHub serves a repository's release assets: under
 *  /releases/latest/download/ and /releases/download/v<version>/. Records each path asked for. */
function serveRelease(release: string) {
  const requested: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      requested.push(path);
      const asset = /^\/releases\/(?:latest\/download|download\/v0\.1\.0)\/([^/]+)$/.exec(path)?.[1];
      const file = asset === undefined ? undefined : join(release, asset);
      return file !== undefined && existsSync(file) ? new Response(Bun.file(file)) : new Response("Not Found", { status: 404 });
    },
  });
  return { releases: `http://localhost:${server.port}/releases`, requested, stop: () => server.stop(true) };
}

type Installed = { readonly code: number; readonly stdout: string; readonly stderr: string };

/** Pipes the release's install.sh to `sh`, as `curl … | sh` does, with HOME at `home`. */
async function runInstaller({ release, releases, home, env = {} }: {
  readonly release: string;
  readonly releases: string;
  readonly home: string;
  readonly env?: Record<string, string>;
}): Promise<Installed> {
  const child = Bun.spawn(["sh"], {
    stdin: Bun.file(join(release, "install.sh")),
    env: { PATH: process.env.PATH, HOME: home, REX_DOCX_RELEASES_URL: releases, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout, stderr };
}

function commandsRun(home: string): string {
  const commands = join(home, "commands");
  return existsSync(commands) ? readFileSync(commands, "utf8") : "";
}

let stop = () => {};
afterEach(() => stop());

describe("install.sh", () => {
  it("installs the latest release for this Mac's chip, then sets up Rex and the agents", async () => {
    const release = standInRelease();
    const served = serveRelease(release);
    stop = served.stop;
    const home = tempDirectory();
    const bin = join(tempDirectory(), "bin");

    const result = await runInstaller({ release, releases: served.releases, home, env: { REX_DOCX_INSTALL_DIR: bin } });

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain(`installed rex-docx ${VERSION} to ${bin}/rex-docx\n`);
    expect(readFileSync(join(bin, "rex-docx"), "utf8")).toBe(standInProgram("arm64"));
    expect(commandsRun(home)).toBe("arm64 rex install\narm64 agent setup\n");
    expect(served.requested.every((path) => path.startsWith("/releases/latest/download/"))).toBe(true);
  });

  it("installs the release REX_DOCX_VERSION names", async () => {
    const release = standInRelease();
    const served = serveRelease(release);
    stop = served.stop;
    const bin = join(tempDirectory(), "bin");

    const result = await runInstaller({
      release,
      releases: served.releases,
      home: tempDirectory(),
      env: { REX_DOCX_INSTALL_DIR: bin, REX_DOCX_VERSION: `v${VERSION}` },
    });

    expect(result.code).toBe(0);
    expect(served.requested).toEqual([`/releases/download/v${VERSION}/SHA256SUMS`, `/releases/download/v${VERSION}/rex-docx-${VERSION}-darwin-arm64.tar.xz`]);
  });

  it("refuses an archive that does not match its checksum, leaving the installed rex-docx in place", async () => {
    const release = standInRelease();
    writeFileSync(join(release, `rex-docx-${VERSION}-darwin-arm64.tar.xz`), "not the archive SHA256SUMS lists");
    const served = serveRelease(release);
    stop = served.stop;
    const home = tempDirectory();
    const bin = join(tempDirectory(), "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "rex-docx"), "the rex-docx already installed");

    const result = await runInstaller({ release, releases: served.releases, home, env: { REX_DOCX_INSTALL_DIR: bin } });

    expect(result).toEqual({
      code: 1,
      stdout: "",
      stderr: `rex-docx install: rex-docx-${VERSION}-darwin-arm64.tar.xz does not match its checksum in SHA256SUMS; nothing was installed\n`,
    });
    expect(readFileSync(join(bin, "rex-docx"), "utf8")).toBe("the rex-docx already installed");
    expect(commandsRun(home)).toBe("");
  });

  it("says which download failed", async () => {
    const release = standInRelease();
    const served = serveRelease(release);
    stop = served.stop;

    const result = await runInstaller({
      release,
      releases: served.releases,
      home: tempDirectory(),
      env: { REX_DOCX_INSTALL_DIR: join(tempDirectory(), "bin"), REX_DOCX_VERSION: "9.9.9" },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toEndWith(`rex-docx install: could not download ${served.releases}/download/v9.9.9/SHA256SUMS\n`);
  });

  it("downloads from the repository the release is for", () => {
    const installer = readFileSync(join(standInRelease(), "install.sh"), "utf8");

    expect(installer).toContain(`repository=${REPOSITORY}\n`);
  });
});

describe("rex-docx.rb", () => {
  it("installs each chip's archive at its release URL, with the checksum SHA256SUMS lists", () => {
    const release = standInRelease();
    const sums = readFileSync(join(release, "SHA256SUMS"), "utf8");
    const checksums = new Map(sums.trimEnd().split("\n").map((line) => {
      const [sum, name] = line.split("  ");
      return [name, sum];
    }));

    const formula = readFileSync(join(release, "rex-docx.rb"), "utf8");
    const download = `https://github.com/${REPOSITORY}/releases/download/v${VERSION}`;

    expect(formula).toContain(`version "${VERSION}"`);
    for (const [block, arch] of [["on_arm", "arm64"], ["on_intel", "x64"]]) {
      const archive = `rex-docx-${VERSION}-darwin-${arch}.tar.xz`;
      expect(formula).toContain(`  ${block} do\n    url "${download}/${archive}"\n    sha256 "${checksums.get(archive)}"\n  end\n`);
    }
    expect(checksums.size).toBe(2);
  });
});
