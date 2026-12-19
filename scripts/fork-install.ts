#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, t3code/no-global-process-runtime -- A plain build-and-install script that runs before any Effect runtime.
/**
 * Builds this fork from the checkout and installs it next to an official T3 Code install, without
 * downloading T3 Code releases. Usage is in docs/operations/fork-install.md.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import { forkIdentity } from "../packages/shared/src/forkIdentity.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const vp = NodePath.join(repoRoot, "node_modules/.bin/vp");

function fail(message: string): never {
  console.error(`\n${forkIdentity.cliCommand} install: ${message}`);
  process.exit(1);
}

function step(message: string) {
  console.log(`\n==> ${message}`);
}

// Variables from a T3 Code session (this script may run inside one) must not reach the build or
// the installed service, or they would point it at the official install. Without a repository,
// the desktop build gets no update feed.
const childEnv = (extra: Record<string, string> = {}) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("T3CODE_") && !key.startsWith("T3_") && key !== "GITHUB_REPOSITORY",
    ),
  ),
  // The build steps call the checkout's own `vp`.
  PATH: `${NodePath.join(repoRoot, "node_modules/.bin")}${NodePath.delimiter}${process.env.PATH ?? ""}`,
  ...extra,
});

function run(command: string, args: ReadonlyArray<string>, env = childEnv()) {
  NodeChildProcess.execFileSync(command, args, { cwd: repoRoot, env, stdio: "inherit" });
}

function output(command: string, args: ReadonlyArray<string>) {
  return NodeChildProcess.execFileSync(command, args, { cwd: repoRoot, encoding: "utf8" }).trim();
}

function hasCommand(name: string) {
  return NodeChildProcess.spawnSync("sh", ["-c", `command -v ${name}`]).status === 0;
}

/** `0.1.17-ola.20261219120000`: newer than every earlier build, and matched to its upstream release. */
function buildVersion() {
  const tag = output("git", [
    "describe",
    "--tags",
    "--abbrev=0",
    "--match",
    "v[0-9]*.[0-9]*.[0-9]*",
  ]);
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return `${tag.slice(1)}-${forkIdentity.versionTag}.${stamp}`;
}

function buildServerArchive(version: string, workDir: string) {
  for (const tool of ["cargo", "tar"]) {
    if (!hasCommand(tool)) fail(`${tool} is required to build the server runtime.`);
  }
  if (!NodeFS.existsSync(vp)) fail("Run `vp i` in the checkout first.");
  const env = childEnv({ APP_VERSION: version, T3CODE_HOST_ONLY_BUILD: "1" });

  step(`Building the web app and server ${version}`);
  run(vp, ["run", "--filter", "t3", "build"], env);

  step("Building the resource monitor");
  run("cargo", [
    "build",
    "--locked",
    "--release",
    "--manifest-path",
    "native/resource-monitor/Cargo.toml",
  ]);
  const monitorDir = NodePath.join(workDir, "resource-monitor", "linux-x64");
  NodeFS.mkdirSync(monitorDir, { recursive: true });
  NodeFS.copyFileSync(
    NodePath.join(repoRoot, "native/resource-monitor/target/release/t3-resource-monitor"),
    NodePath.join(monitorDir, "t3-resource-monitor"),
  );

  // An explicit target builds with the exact Node from package.json, whatever Node runs this.
  step("Building the server executable");
  run("node", ["apps/server/scripts/cli.ts", "build-exe", "--target", "linux-x64"], env);

  step("Packing the runtime");
  const outputDir = NodePath.join(workDir, "archive");
  run(
    "node",
    [
      "scripts/build-cli-archive.ts",
      "--platform",
      "linux",
      "--arch",
      "x64",
      "--version",
      version,
      "--resource-monitor-dir",
      NodePath.join(workDir, "resource-monitor"),
      "--output-dir",
      outputDir,
    ],
    env,
  );
  const [archive] = NodeFS.readdirSync(outputDir).filter((name) => name.endsWith(".tar.gz"));
  if (archive === undefined) fail(`No runtime archive in ${outputDir}.`);
  return NodePath.join(outputDir, archive);
}

/** Unpacks into `<home>/runtime/versions/<version>`, the layout the service install reuses. */
function installRuntime(archive: string, home: string) {
  const versionsDir = NodePath.join(home, "runtime", "versions");
  NodeFS.mkdirSync(versionsDir, { recursive: true });
  const staging = NodeFS.mkdtempSync(NodePath.join(versionsDir, ".staging-"));
  try {
    run("tar", ["-xzf", archive, "-C", staging, "--strip-components=1"]);
    // Prints `t3 v<version>`.
    const version = output(NodePath.join(staging, "t3"), ["--version"])
      .split(/\s+/)
      .at(-1)!
      .replace(/^v/, "");
    const versionDir = NodePath.join(versionsDir, version);
    if (NodeFS.existsSync(NodePath.join(versionDir, ".install-complete"))) {
      console.log(`${version} is already installed.`);
      return { version, versionDir };
    }
    NodeFS.writeFileSync(NodePath.join(staging, ".install-complete"), `${version}\n`);
    NodeFS.rmSync(versionDir, { recursive: true, force: true });
    NodeFS.renameSync(staging, versionDir);
    return { version, versionDir };
  } finally {
    NodeFS.rmSync(staging, { recursive: true, force: true });
  }
}

/** A consistent copy of the live database, taken while the old version still runs. */
async function backupDatabase(home: string, version: string) {
  const database = NodePath.join(home, "userdata", "statev2.sqlite");
  if (!NodeFS.existsSync(database)) return undefined;
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const target = NodePath.join(home, "backups", `${stamp}-before-${version}`, "statev2.sqlite");
  NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true, mode: 0o700 });
  const source = new NodeSqlite.DatabaseSync(database, { readOnly: true });
  try {
    await NodeSqlite.backup(source, target);
  } finally {
    source.close();
  }
  return target;
}

/** Keeps every value the user set; adds only what a first install needs. */
function prepareServiceEnv(home: string, port: string) {
  const file = NodePath.join(home, "service.env");
  const current = NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
  const has = (key: string) => new RegExp(`^\\s*(?:export\\s+)?${key}=`, "m").test(current);
  const added = [
    ...(has("T3CODE_PORT") ? [] : [`T3CODE_PORT=${port}`]),
    ...(has("T3CODE_HOST") || has("T3CODE_LAN") ? [] : ["T3CODE_HOST=127.0.0.1"]),
  ];
  if (added.length === 0) return;
  NodeFS.mkdirSync(home, { recursive: true, mode: 0o700 });
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  NodeFS.writeFileSync(file, `${current}${separator}${added.join("\n")}\n`, { mode: 0o600 });
}

async function installServer(flags: Record<string, string | undefined>) {
  if (process.platform !== "linux") fail("This installer supports Linux only.");
  const home = NodePath.resolve(
    flags.home ?? NodePath.join(NodeOS.homedir(), forkIdentity.homeDirName),
  );
  const binDir = NodePath.resolve(
    flags["bin-dir"] ?? NodePath.join(NodeOS.homedir(), ".local", "bin"),
  );
  const port = flags.port ?? String(forkIdentity.defaultPort);
  if (!/^\d+$/.test(port)) fail(`--port must be a number, got ${port}.`);

  const workDir = NodeFS.mkdtempSync(
    NodePath.join(NodeOS.tmpdir(), `${forkIdentity.serviceName}-build-`),
  );
  try {
    const archive = flags.archive
      ? NodePath.resolve(flags.archive)
      : buildServerArchive(buildVersion(), workDir);

    step(`Installing into ${home}`);
    const { version, versionDir } = installRuntime(archive, home);
    const backup = await backupDatabase(home, version);
    if (backup !== undefined) console.log(`Database backup: ${backup}`);
    prepareServiceEnv(home, port);

    const executable = NodePath.join(versionDir, "t3");
    const env = childEnv({ T3CODE_HOME: home, T3CODE_INSTALL_BIN_DIR: binDir });
    run(executable, ["install"], env);
    run(executable, ["service", "install", "--base-dir", home], env);
    step(
      `${forkIdentity.name} ${version} is installed. Run \`${forkIdentity.cliCommand} service status\` to check it.`,
    );
  } finally {
    NodeFS.rmSync(workDir, { recursive: true, force: true });
  }
}

function buildDesktop() {
  if (process.platform !== "linux") fail("This build supports Linux only.");
  const version = buildVersion();
  step(`Building the desktop app ${version} for this machine only`);
  run(
    "node",
    [
      "scripts/build-desktop-artifact.ts",
      "--platform",
      "linux",
      "--target",
      "AppImage",
      "--arch",
      "x64",
      "--build-version",
      version,
    ],
    childEnv({ T3CODE_HOST_ONLY_BUILD: "1" }),
  );
  step(`The AppImage is in ${NodePath.join(repoRoot, "release")}.`);
}

const { positionals, values } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    home: { type: "string" },
    "bin-dir": { type: "string" },
    port: { type: "string" },
    archive: { type: "string" },
  },
});

switch (positionals[0]) {
  case "server":
    await installServer(values);
    break;
  case "desktop":
    buildDesktop();
    break;
  default:
    fail("Usage: node scripts/fork-install.ts server|desktop [options]");
}
