import { vi } from "vite-plus/test";

import type { ForkIdentity } from "../forkIdentity.ts";

// Upstream tests assert the official names and update behavior, so they run with those values.
vi.mock(import("../forkIdentity.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  forkIdentity: {
    name: "T3 Code",
    appId: "com.t3tools.t3code",
    linuxAppId: "com.t3tools.T3Code",
    urlScheme: "t3code",
    homeDirName: ".t3",
    electronProfile: "t3code-v2",
    serviceName: "t3code",
    cliCommand: "t3",
    defaultPort: 3773,
    iconDir: null,
    versionTag: "",
    installsOfficialReleases: true,
  } satisfies ForkIdentity,
}));
