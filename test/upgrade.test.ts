import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { writeReleaseFiles } from "../scripts/release.ts";
import { releasesUrl, upgrade } from "../src/upgrade.ts";
import { rexDocx, tempDirectory } from "./support/files.ts";

/** A stand-in for a rex-docx at `version`: prints the version, and appends every other command it is
 *  given to `log`. */
function standInProgram({ version, log }: { readonly version: string; readonly log: string }): string {
  return `#!/bin/sh
if [ "$1" = --version ]; then echo ${version}; exit 0; fi
echo "$*" >> "${log}"
echo "rex-docx ${version} ran $*"
`;
}

function writeProgram(path: string, source: string): void {
  writeFileSync(path, source);
  chmodSync(path, 0o755);
}

/** A release at `version` as `bun run release` lays it out, holding stand-ins for both builds. */
function standInRelease({ version, log }: { readonly version: string; readonly log: string }): string {
  const release = tempDirectory();
  const archives = ["arm64", "x64"].map((arch) => {
    const contents = tempDirectory();
    writeProgram(join(contents, "rex-docx"), standInProgram({ version, log }));
    const archive = join(release, `rex-docx-${version}-darwin-${arch}.tar.xz`);
    const tar = Bun.spawnSync(["tar", "-cJf", archive, "-C", contents, "rex-docx"]);
    if (!tar.success) throw new Error(`tar failed: ${tar.stderr.toString()}`);
    return archive;
  });
  writeReleaseFiles({ release, version, repository: "someone/rex-docx", archives });
  return release;
}

/** Serves `release`, the latest release, at `version`, as GitHub serves a repository's release
 *  assets: under /releases/latest/download/ and /releases/download/v<version>/. Records each path
 *  asked for. */
function serveRelease({ release, version }: { readonly release: string; readonly version: string }) {
  const requested: string[] = [];
  const assets = new RegExp(`^/releases/(?:latest/download|download/v${version.replaceAll(".", "\\.")})/([^/]+)$`);
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      requested.push(path);
      const asset = assets.exec(path)?.[1];
      const file = asset === undefined ? undefined : join(release, asset);
      return file !== undefined && existsSync(file) ? new Response(Bun.file(file)) : new Response("Not Found", { status: 404 });
    },
  });
  return { releases: `http://localhost:${server.port}/releases`, requested, stop: () => server.stop(true) };
}

const INSTALLED = `#!/bin/sh
echo 0.1.0
`;

/** A directory holding an installed rex-docx 0.1.0, and a log its stand-ins append to. */
function installation(): { readonly program: string; readonly log: string } {
  const bin = tempDirectory();
  writeProgram(join(bin, "rex-docx"), INSTALLED);
  return { program: join(bin, "rex-docx"), log: join(tempDirectory(), "commands") };
}

function commandsRun(log: string): string {
  return existsSync(log) ? readFileSync(log, "utf8") : "";
}

async function versionOf(program: string): Promise<string> {
  const child = Bun.spawn([program, "--version"], { stdout: "pipe" });
  return (await new Response(child.stdout).text()).trim();
}

let stop = () => {};
afterEach(() => stop());

describe("upgrade", () => {
  it("replaces an older installed rex-docx with the newest release, then runs its rex install", async () => {
    const { program, log } = installation();
    const served = serveRelease({ release: standInRelease({ version: "0.2.0", log }), version: "0.2.0" });
    stop = served.stop;

    const lines = await upgrade({ program, current: "0.1.0", releases: served.releases, arch: "arm64" });

    expect(lines).toEqual(["upgraded rex-docx 0.1.0 to 0.2.0", "rex-docx 0.2.0 ran rex install"]);
    expect(await versionOf(program)).toBe("0.2.0");
    expect(commandsRun(log)).toBe("rex install\n");
    expect(served.requested).toEqual(["/releases/latest/download/SHA256SUMS", "/releases/download/v0.2.0/rex-docx-0.2.0-darwin-arm64.tar.xz"]);
  });

  it("downloads the archive for the chip it is given", async () => {
    const { program, log } = installation();
    const served = serveRelease({ release: standInRelease({ version: "0.2.0", log }), version: "0.2.0" });
    stop = served.stop;

    await upgrade({ program, current: "0.1.0", releases: served.releases, arch: "x64" });

    expect(served.requested).toContain("/releases/download/v0.2.0/rex-docx-0.2.0-darwin-x64.tar.xz");
  });

  it("changes nothing when the installed rex-docx is already the newest", async () => {
    const { program, log } = installation();
    const served = serveRelease({ release: standInRelease({ version: "0.1.0", log }), version: "0.1.0" });
    stop = served.stop;

    const lines = await upgrade({ program, current: "0.1.0", releases: served.releases, arch: "arm64" });

    expect(lines).toEqual(["rex-docx 0.1.0 is already the newest; the latest release is 0.1.0"]);
    expect(readFileSync(program, "utf8")).toBe(INSTALLED);
    expect(commandsRun(log)).toBe("");
    expect(served.requested).toEqual(["/releases/latest/download/SHA256SUMS"]);
  });

  it("compares versions by their numbers, so 0.10.0 is newer than 0.9.0", async () => {
    const { program, log } = installation();
    const served = serveRelease({ release: standInRelease({ version: "0.10.0", log }), version: "0.10.0" });
    stop = served.stop;

    const lines = await upgrade({ program, current: "0.9.0", releases: served.releases, arch: "arm64" });

    expect(lines[0]).toBe("upgraded rex-docx 0.9.0 to 0.10.0");
  });

  it("leaves the installed rex-docx byte for byte when the archive does not match its checksum", async () => {
    const { program, log } = installation();
    const release = standInRelease({ version: "0.2.0", log });
    writeFileSync(join(release, "rex-docx-0.2.0-darwin-arm64.tar.xz"), "not the archive SHA256SUMS lists");
    const served = serveRelease({ release, version: "0.2.0" });
    stop = served.stop;

    const upgrading = upgrade({ program, current: "0.1.0", releases: served.releases, arch: "arm64" });

    await expect(upgrading).rejects.toThrow("rex-docx-0.2.0-darwin-arm64.tar.xz does not match its checksum in SHA256SUMS; rex-docx was not changed");
    expect(readFileSync(program, "utf8")).toBe(INSTALLED);
    expect(readdirSync(join(program, ".."))).toEqual(["rex-docx"]);
    expect(commandsRun(log)).toBe("");
  });

  it("leaves the installed rex-docx as it was when a download fails, saying which", async () => {
    const { program, log } = installation();
    const release = standInRelease({ version: "0.2.0", log });
    rmSync(join(release, "rex-docx-0.2.0-darwin-arm64.tar.xz"));
    const served = serveRelease({ release, version: "0.2.0" });
    stop = served.stop;

    const upgrading = upgrade({ program, current: "0.1.0", releases: served.releases, arch: "arm64" });

    await expect(upgrading).rejects.toThrow(
      `could not download ${served.releases}/download/v0.2.0/rex-docx-0.2.0-darwin-arm64.tar.xz (404 Not Found)`,
    );
    expect(readFileSync(program, "utf8")).toBe(INSTALLED);
    expect(commandsRun(log)).toBe("");
  });

  it("refuses a rex-docx Homebrew installed, before downloading anything", async () => {
    const { log } = installation();
    const bin = join(tempDirectory(), "Cellar", "rex-docx", "0.1.0", "bin");
    mkdirSync(bin, { recursive: true });
    const program = join(bin, "rex-docx");
    writeProgram(program, INSTALLED);
    const served = serveRelease({ release: standInRelease({ version: "0.2.0", log }), version: "0.2.0" });
    stop = served.stop;

    const upgrading = upgrade({ program, current: "0.1.0", releases: served.releases, arch: "arm64" });

    await expect(upgrading).rejects.toThrow("was installed by Homebrew; run `brew upgrade rex-docx`, then `rex-docx rex install`");
    expect(readFileSync(program, "utf8")).toBe(INSTALLED);
    expect(served.requested).toEqual([]);
  });
});

describe("releasesUrl", () => {
  it("refuses the placeholder repository", () => {
    expect(() => releasesUrl({ repository: "OWNER/rex-docx", env: {} })).toThrow(
      "this rex-docx was built for the placeholder repository OWNER/rex-docx, which has no releases",
    );
  });

  it("is the repository's GitHub releases", () => {
    expect(releasesUrl({ repository: "someone/rex-docx", env: {} })).toBe("https://github.com/someone/rex-docx/releases");
  });

  it("is REX_DOCX_RELEASES_URL when that is set, as for the installer", () => {
    expect(releasesUrl({ repository: "OWNER/rex-docx", env: { REX_DOCX_RELEASES_URL: "http://localhost:1/releases" } })).toBe(
      "http://localhost:1/releases",
    );
  });
});

describe("rex-docx upgrade", () => {
  it("refuses to run from source, saying what to do instead", async () => {
    const result = await rexDocx(["upgrade"], tempDirectory(), { REX_DOCX_RELEASES_URL: "http://localhost:1/releases" });

    expect(result).toEqual({
      code: 1,
      stdout: "",
      stderr:
        "rex-docx: this rex-docx runs from source, and upgrade replaces an installed release; update the checkout and run ./install.sh\n",
    });
  });
});
