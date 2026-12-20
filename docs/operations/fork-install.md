# Ola Code: install this fork next to T3 Code

Ola Code is an unofficial fork of T3 Code. It is not affiliated with or endorsed by T3 Tools, Inc. It runs on the same Linux machine as an official T3 Code install, and the two never share data, services, commands, or updates.

|                                   | Official T3 Code      | Ola Code             |
| --------------------------------- | --------------------- | -------------------- |
| Data folder                       | `~/.t3`               | `~/.ola-code`        |
| Default port                      | 3773                  | 3780                 |
| Command                           | `t3`                  | `ola-code`           |
| User service                      | `t3code.service`      | `ola-code.service`   |
| Desktop profile                   | `~/.config/t3code-v2` | `~/.config/ola-code` |
| URL scheme registered with the OS | `t3code`              | `ola-code`           |

All of these come from [`packages/shared/src/forkIdentity.ts`](../../packages/shared/src/forkIdentity.ts). To rename the fork, edit that file, then install again. A rename makes a new, empty install; move the data folder by hand if you want to keep it.

Ola Code never installs an official release. The server reports that it cannot update itself, so official clients do not offer to update it. `ola-code update` and the service install refuse to download T3 Code releases, and the desktop app's updater is off. Update Ola Code from its checkout instead.

## Install or update the server

On the Linux host, from a checkout of this fork:

```sh
vp i
node scripts/fork-install.ts server
```

The command needs `cargo` and systemd lingering (`sudo loginctl enable-linger "$(id -un)"`). It builds a self-contained runtime from the checkout, puts it in `~/.ola-code/runtime/versions/<version>`, installs the `ola-code` command in `~/.local/bin`, and installs and starts `ola-code.service`. The server listens on `127.0.0.1:3780`.

To update, pull the checkout and run the same command again. Each build gets a newer version, for example `0.1.17-ola.20261219120000`. Before the service switches to it, the command copies the database to `~/.ola-code/backups/<time>-before-<version>/`. Your data and `~/.ola-code/service.env` stay as they are.

Check the service with `ola-code service status`, and restart it with `ola-code service restart`. Settings such as the port go in `~/.ola-code/service.env`, as described in [Background service](../user/background-service.md).

## Connect the official apps over Tailscale

The official T3 Code apps for Mac and iPhone can use the Ola Code server like any other T3 Code server. Ola Code uses its own Tailscale Serve port, so it does not change the routes of the official server.

1. On the host, run `ola-code pair --tailscale --tailscale-serve-port 9443`. Pick a free HTTPS port: 443 and 8443 are in use, and the command refuses a port that another server uses. The first run adds a lasting Tailscale Serve route from `https://<host>.<tailnet>.ts.net:9443` to Ola Code. It then prints a pairing link and a QR code.
2. On the Mac, open T3 Code, choose **Settings → Environments → Add environment**, and paste the pairing link.
3. On the iPhone, open T3 Code, choose **Add environment**, and scan the QR code.

Each pairing link works once. Run the same command again for each device. To remove the route, run `tailscale serve --https=9443 --set-path=/ off`.

## Desktop app

```sh
node scripts/fork-install.ts desktop
```

This builds `release/Ola-Code-<version>-x86_64.AppImage`. The build uses this machine's glibc, so the AppImage runs only on this machine or one with the same or a newer glibc. Do not distribute it. Release builds keep their glibc limit.

The desktop app has its own profile and data, starts its own server on port 3780 (or the next free port), and adds the `ola-code` command. It registers only `ola-code` links and opens them, for example `ola-code://pair?...` or `ola-code://new?prompt=...`. `t3code` links, including the pairing links that `ola-code pair` prints for the official apps, still open the official app. T3 Connect sign-in does not work in the Ola Code desktop app, because it returns through a `t3code` link.

## Icons

Ola Code has its own icon: a white ring with a `>_` prompt on teal. It is easy to tell apart from T3 Code in the launcher, the taskbar, and the browser tab. The source is [`assets/ola-code/icon.svg`](../../assets/ola-code/icon.svg); `sh assets/ola-code/generate.sh` renders the app icon and favicons from it.

## Theme

The install makes OpenCode the default theme of the Ola Code server. It uses the exact colors of opencode's own desktop theme (`oc-2` in opencode v2.6.6), in light and dark. The file is [`assets/ola-code/themes/opencode.json`](../../assets/ola-code/themes/opencode.json). Later installs update it but do not switch anyone's theme.

Server themes apply only in clients that the Ola Code server serves (its own web app and the Ola Code desktop app). In the official apps on another machine, choose **Settings → Appearance → Add theme** and import that file once. The iPhone app does not support custom themes.

## Remove Ola Code

```sh
ola-code uninstall
rm -rf ~/.ola-code
```

`ola-code uninstall` stops and removes the service, the command, and the downloaded runtimes, and keeps `~/.ola-code/userdata`. The second command deletes all Ola Code data, including its threads. For the desktop app, also delete the AppImage, `~/.config/ola-code`, and `~/.local/share/applications/io.github.oflabs44.OlaCode.desktop`.
