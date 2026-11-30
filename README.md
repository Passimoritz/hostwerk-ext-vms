![Virtual machines](banner.svg)

# Virtual machines

Virtual machines like VirtualBox – only simpler and faster: ready-made Linux VMs in about a minute (cloud image with user, SSH key and guest agent), installing from an ISO (Windows, Linux, anything else), import from VirtualBox, VMware and Hyper-V. The screen right inside Hostwerk with mouse and keyboard, serial console, snapshots even while running, templates with linked clones in seconds, live port forwarding, backups, autostart and hardware acceleration (WHPX, KVM, HVF) through QEMU. Existing VirtualBox VMs at a glance as well.

[Deutsch](README.de.md) · An official [Hostwerk](https://github.com/Passimoritz/hostwerk-public) extension (SDK 2.7, native extension)

## What it does

- **Ready in a minute** – Debian, Ubuntu, AlmaLinux, Rocky, CentOS Stream, openSUSE, Arch and Fedora cloud images with your user, password or SSH key, guest agent and the right disk size; checksum checked on every download
- **Install from ISO** – Windows (UEFI, SATA, e1000e), Linux, BSD and everything else; Alpine, Debian and Ubuntu installers downloadable in one click
- **macOS** – 15 versions from Tahoe 26 down to Lion 10.7 (only Sequoia installed here) as a guest on a PC with Windows 11 or Linux: Apple's own installer, fetched from Apple's servers without an account and checked against Apple's signature; on Windows through QEMU with KVM in Hostwerk's own small WSL distribution, set up with the first macOS VM
- **Screen inside Hostwerk** – mouse and keyboard (every key goes to the VM, in full screen also Alt+Tab and the Windows key; Right Ctrl gives the keyboard back), a shortcuts menu for Ctrl+Alt+Del and other keys this PC keeps, a shared clipboard both ways (Ctrl+C / Ctrl+V), screenshot, full screen; or a separate window on this PC; plus the serial console
- **Snapshots even while running** – disk snapshots of running VMs (with a frozen file system through the guest agent), with RAM where the accelerator allows it
- **Templates and linked clones** – turn a VM into a template and create new VMs from it in seconds
- **Import and export** – VirtualBox VMs (taken over with CPU, RAM and disks), OVA/OVF, VDI, VMDK, VHD(X), qcow2 and raw images; export the whole VM as one appliance file (OVA, for VirtualBox, VMware, Proxmox) or a single disk as VDI, VMDK, VHDX, VHD or qcow2
- **Files in the VM** – a file browser for the running VM through the guest agent: walk through the folders, download, upload into the open folder (button or drag & drop), make folders, delete – no network share or SSH needed. macOS has no guest agent: there the same browser works over SSH, after switching on “Remote Login” and adding Hostwerk’s key once
- **New password** – set the password of a user inside the running VM through the guest agent, for a VM you are locked out of
- **Graphics** – Standard, virtio, QXL, VMware SVGA, Cirrus for old systems and 3D (virgl, in an own window); start resolution and video memory where the card has them
- **Overview** – search, filter and order for many VMs, the load of running VMs on their cards, CPU and memory of the last minutes, rename, notes on snapshots
- **Network** – SSH forwarding set up automatically, more port forwards added live while the VM runs, IP addresses through the guest agent
- **Hostwerk all the way** – overview, search, start/stop, scheduled tasks, backups in the backup centre, autostart, crash restart, CPU/RAM graphs
- **Disk space** – what every VM, its backups and snapshots take; backups of deleted VMs, unused downloads and leftovers go after a question; “Compact …” can compress a disk; deleting a VM asks whether its backups go too
- **Stays current** – at most once a day the release lists of Debian (deb.debian.org), Ubuntu (changelogs.ubuntu.com), AlmaLinux, Rocky, CentOS, openSUSE, Linux Mint, FreeBSD (their download servers) and OSX-KVM (raw.githubusercontent.com) are read, so new releases appear without an update
- **Packed images** – Kali ready-made, OPNsense and Home Assistant OS are checked and unpacked (single .xz/.bz2 files in WSL on Windows)
- **Hang warning** – a VM that installs or updates itself and does nothing for 15 minutes says so
- **Trial run** – start a VM on a throw-away layer, then keep the changes or discard them
- **Groups** – start several VMs in order, shut them down in reverse
- **VirtualBox at a glance** – start, stop, snapshots and screenshot of existing VirtualBox VMs

## Install

In Hostwerk: **Extensions → Discover** and click “Install”.

Native extensions run as part of Hostwerk (own server and interface part). That is why Hostwerk only installs them from the official catalogue (with checksum) or in developer mode.

## Data

Each VM lives in its own folder under `<Hostwerk>/vms/<id>/` (disks, UEFI variables, cloud-init seed, `vm.json`). Backups go to `<Hostwerk>/vms/.backups/`. Removing the extension deletes nothing; VirtualBox VMs stay where VirtualBox keeps them.

## Develop

```bash
node --test tests/*.test.js          # tests
node build-native.js .               # build the interface (sdk/build-native.js from hostwerk-public)
node check.js . --strict             # same check as the catalogue (sdk/check.js)
node tests/live/real-life.js <folder> # real-life test: real Hostwerk, QEMU, downloads, SSH, VirtualBox (~400 MB)
node tests/live/macos.js <folder>     # macOS guest: engine, Apple's recovery image, start into the recovery (~3 GB)
```

The real-life test starts a Hostwerk test instance with this extension and drives everything through its API: a Debian
cloud VM (download with checksum, SSH login, guest agent, screen, serial console, live port forwarding, live snapshot,
live backup, clean shutdown, snapshot and backup restore, template with linked clone), an Alpine installer ISO (typing on
the screen, ISO change while running) and a VirtualBox VM (start, screenshot, snapshot, takeover into QEMU). Other
VirtualBox VMs on the PC are never changed – the test only checks that deleting them is refused.

**Engine notes.** QEMU uses WHPX on Windows, KVM on Linux and HVF on macOS. WHPX cannot save the memory of a running VM
(no dirty-page tracking), so snapshots of running VMs are disk snapshots there – consistent through the guest agent's
file-system freeze; with KVM/HVF/TCG snapshots can include the memory. A restart from inside the guest would hang under
WHPX, so every VM there runs with `-no-reboot` and Hostwerk starts QEMU again by itself (the VM shows “Starting” for a
moment, then “Running”).

**macOS guests.** They need KVM: QEMU's own on Linux, and on Windows a QEMU inside WSL2 – WHPX hands the guest the
real CPU maker, and Apple's kernel then stops right after the boot loader (tried on a Ryzen 7800X3D with QEMU 11.1).
Hostwerk keeps its own WSL distribution `hostwerk-vms` (Alpine with QEMU, in `<Hostwerk>/vms/.wsl`) and touches no
other one. The VM folder stays on Windows (QEMU reaches it under `/mnt/<drive>/…`), its sockets are reached on
127.0.0.1 as always, and Hostwerk's process is `wsl.exe` – so the CPU and memory shown are not QEMU's, and a
forwarding “into the home network” ends at WSL. WSL has its own memory limit (half of the PC's by default): raise
`memory=` under `[wsl2]` in `.wslconfig` for bigger VMs. A macOS VM boots OpenCore (the image of the OSX-KVM project,
a fixed commit with a fixed checksum) from a small first disk; Apple's recovery image is one more disk until you
remove it. Signing in with an Apple Account can fail (App Store, iCloud – Apple checks the Mac's serial number) and no graphics acceleration (no Metal). The start resolution can be chosen (tested in the boot menu and macOS Recovery). No guest agent, internal networks, network bridge, encrypted disks or sound for macOS VMs; a Mac as the
host is not supported. macOS does not answer the power button of a VM: “Shut down” asks a small launchd service in
macOS instead (the VM page shows the line that installs it; `GET /api/vms/<id>/macos/helper`), reached through a
forwarded port on 127.0.0.1. Only Sequoia was installed and run in the tests. Apple's licence allows macOS in a VM on Apple
hardware only, and macOS 26 is the last version for Intel/AMD PCs.

**Scripts and other tools.** QMP, the guest agent and the serial console are QEMU sockets on 127.0.0.1 that take one
client at a time – Hostwerk holds them while a VM runs, so a second program gets “connection refused” or a timeout
there. Use Hostwerk's API instead (same login as the page, e.g. the header `x-hostwerk-key`):
`POST /api/vms/<id>/guest/exec` `{ "command": "…", "timeoutMs": 60000 }` (through the guest agent),
`GET|POST /api/vms/<id>/serial`, `GET /api/vms/<id>/screen` (PNG), `POST /api/vms/<id>/type` `{ "text": "…" }`,
`POST /api/vms/<id>/combo` `{ "combo": "ctrl-alt-del" }` or `{ "keys": ["ctrl", "alt", "t"] }`,
`GET /api/vms/<id>/clipboard?watch=1` (text copied in the VM) and `POST /api/vms/<id>/clipboard` `{ "text": "…" }` (spice-vdagent in the VM, or on Linux the guest agent with wl-clipboard/Klipper/xclip), `…/restart`, `…/stop`, `…/reset`, `GET /api/vms/<id>/guest/download?path=…` and
`POST /api/vms/<id>/guest/upload?name=…` (the file as the request body; with `&dir=…` into that folder of the VM).
Files and users in the VM: `GET /api/vms/<id>/guest/files?path=…` (one folder; without `path` the home of the VM's
user), `POST …/guest/files/mkdir` `{ "path": "…", "name": "…" }`, `POST …/guest/files/delete` `{ "path": "…" }`,
`GET …/guest/users` and `POST …/guest/password` `{ "user": "…", "password": "…" }`. Export while the VM is off:
`POST /api/vms/<id>/export-ova` `{ "dest": "…\\vm.ova" }` (the whole VM) or `POST /api/vms/<id>/export`
`{ "disk": "disk0", "format": "vdi", "dest": "…" }` (one disk) – both answer with a job.

Interface source in `ui/src`, server part in `server/`. Texts in the code are English, German is in `locales/de.json`.

## License

MIT
