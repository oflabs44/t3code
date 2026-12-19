/**
 * The identity of this unofficial fork. It lets the fork run on the same machine as the official
 * T3 Code without sharing data, services, commands, or updates. Rename the fork here.
 * Server, desktop, and script tests run with the official values (`testing/officialIdentity.ts`).
 */
export interface ForkIdentity {
  /** Shown to people: window titles, service descriptions, the desktop app. */
  readonly name: string;
  /** Reverse-DNS id: desktop app id, Windows app model id, launchd label prefix. */
  readonly appId: string;
  /** Linux desktop entry and window class. */
  readonly linuxAppId: string;
  /** The URL scheme the desktop app registers with the operating system. */
  readonly urlScheme: string;
  /** The data folder in the home directory. */
  readonly homeDirName: string;
  /** The desktop app's Electron profile folder. */
  readonly electronProfile: string;
  /** systemd unit, scheduled task, executable, and per-app folder and socket names. */
  readonly serviceName: string;
  /** The command people type. */
  readonly cliCommand: string;
  readonly defaultPort: number;
  /** Folder of the fork's recoloured icons (`generate.sh` there makes them); null keeps T3 Code's. */
  readonly iconDir: string | null;
  /** Prerelease tag in the version of local builds. */
  readonly versionTag: string;
  /** When false, nothing installs an official release: no self-update, no runtime download. */
  readonly installsOfficialReleases: boolean;
}

export const forkIdentity: ForkIdentity = {
  name: "Ola Code",
  appId: "io.github.oflabs44.olacode",
  linuxAppId: "io.github.oflabs44.OlaCode",
  urlScheme: "ola-code",
  homeDirName: ".ola-code",
  electronProfile: "ola-code",
  serviceName: "ola-code",
  cliCommand: "ola-code",
  defaultPort: 3780,
  iconDir: "assets/ola-code",
  versionTag: "ola",
  installsOfficialReleases: false,
};

export const FORK_UPDATES_DISABLED_MESSAGE = `${forkIdentity.name} is an unofficial build and does not install official T3 Code releases; update it from its source checkout`;
