![Virtuelle Maschinen](banner.svg)

# Virtuelle Maschinen

Virtuelle Maschinen wie mit VirtualBox – nur einfacher und schneller: fertige Linux-VMs in rund einer Minute (Cloud-Image mit Benutzer, SSH-Schlüssel und Gast-Agent), Installation von ISO (Windows, Linux, alles andere), Import aus VirtualBox, VMware und Hyper-V. Bildschirm direkt in Hostwerk mit Maus und Tastatur, serielle Konsole, Snapshots auch im laufenden Betrieb, Vorlagen mit verknüpften Klonen in Sekunden, Portweiterleitungen live, Sicherungen, Autostart und Hardware-Beschleunigung (WHPX, KVM, HVF) über QEMU. Vorhandene VirtualBox-VMs gleich mit im Blick.

[English](README.md) · Eine offizielle [Hostwerk](https://github.com/Passimoritz/hostwerk-public) Erweiterung (SDK 2.7, native Erweiterung)

## Was sie kann

- **In einer Minute fertig** – Cloud-Images von Debian, Ubuntu, AlmaLinux, Rocky, CentOS Stream, openSUSE, Arch und Fedora mit deinem Benutzer, Passwort oder SSH-Schlüssel, Gast-Agent und passender Plattengröße; Prüfsumme bei jedem Download geprüft
- **Installation von ISO** – Windows (UEFI, SATA, e1000e), Linux, BSD und alles andere; Installer von Alpine, Debian und Ubuntu mit einem Klick geladen
- **macOS** – 15 Versionen von Tahoe 26 bis Lion 10.7 (hier installiert nur Sequoia) als Gast auf einem PC mit Windows 11 oder Linux: Apples eigener Installer, ohne Konto von Apples Servern geladen und gegen Apples Signatur geprüft; unter Windows über QEMU mit KVM in Hostwerks eigener kleiner WSL-Distribution, eingerichtet mit der ersten macOS-VM
- **Bildschirm in Hostwerk** – Maus und Tastatur (jede Taste geht an die VM, im Vollbild auch Alt+Tab und die Windows-Taste; die rechte Strg-Taste gibt die Tastatur zurück), ein Menü für Strg+Alt+Entf und andere Tasten, die dieser PC für sich behält, eine gemeinsame Zwischenablage in beide Richtungen (Strg+C / Strg+V), Bildschirmfoto, Vollbild; oder ein eigenes Fenster auf diesem PC; dazu die serielle Konsole
- **Snapshots auch im laufenden Betrieb** – Platten-Snapshots laufender VMs (mit eingefrorenem Dateisystem über den Gast-Agenten), mit Arbeitsspeicher, wo der Beschleuniger es erlaubt
- **Vorlagen und verknüpfte Klone** – eine VM zur Vorlage machen und daraus in Sekunden neue VMs anlegen
- **Import und Export** – VirtualBox-VMs (mit CPU, RAM und Platten übernommen), OVA/OVF, VDI, VMDK, VHD(X), qcow2 und Rohabbilder; Export der ganzen VM als eine Appliance-Datei (OVA, für VirtualBox, VMware, Proxmox) oder einer einzelnen Platte als VDI, VMDK, VHDX, VHD oder qcow2
- **Dateien in der VM** – ein Dateibrowser für die laufende VM über den Gast-Agenten: Ordner durchblättern, herunterladen, in den offenen Ordner hochladen (Knopf oder Ziehen), Ordner anlegen, löschen – ohne Netzwerkfreigabe oder SSH. macOS hat keinen Gast-Agenten: Dort läuft derselbe Dateibrowser über SSH, nachdem einmal „Entfernte Anmeldung“ eingeschaltet und Hostwerks Schlüssel eingetragen ist
- **Neues Passwort** – das Passwort eines Benutzers in der laufenden VM über den Gast-Agenten setzen, für eine VM, aus der man ausgesperrt ist
- **Grafik** – Standard, virtio, QXL, VMware SVGA, Cirrus für alte Systeme und 3D (virgl, im eigenen Fenster); Startauflösung und Videospeicher, wo die Karte das kann
- **Übersicht** – Suche, Filter und Sortierung bei vielen VMs, Auslastung laufender VMs auf der Karte, CPU und Arbeitsspeicher der letzten Minuten, Umbenennen, Notizen an Snapshots
- **Netzwerk** – SSH-Weiterleitung automatisch, weitere Portweiterleitungen live im laufenden Betrieb, IP-Adressen über den Gast-Agenten
- **Ganz Hostwerk** – Übersicht, Suche, Start/Stopp, Aufgaben, Sicherungen in der Sicherungs-Zentrale, Autostart, Neustart nach Absturz, CPU-/RAM-Verlauf
- **Speicherplatz** – was jede VM, ihre Sicherungen und Snapshots belegen; Sicherungen gelöschter VMs, ungenutzte Downloads und Reste verschwinden nach Rückfrage; „Verkleinern …“ kann eine Platte komprimieren; beim Löschen einer VM kommt die Frage, ob ihre Sicherungen mit weg sollen
- **Bleibt aktuell** – höchstens einmal am Tag werden die Versionslisten von Debian (deb.debian.org), Ubuntu (changelogs.ubuntu.com), AlmaLinux, Rocky, CentOS, openSUSE, Linux Mint, FreeBSD (deren Download-Server) und OSX-KVM (raw.githubusercontent.com) gelesen; neue Versionen erscheinen ohne Update
- **Gepackte Abbilder** – Kali fertig eingerichtet, OPNsense und Home Assistant OS werden geprüft und entpackt (einzelne .xz/.bz2-Dateien unter Windows in WSL)
- **Stillstand-Warnung** – eine VM, die sich installiert oder aktualisiert und 15 Minuten nichts tut, meldet das
- **Testlauf** – eine VM auf einer Wegwerf-Schicht starten, danach Änderungen übernehmen oder verwerfen
- **Gruppen** – mehrere VMs der Reihe nach starten, in umgekehrter Reihenfolge herunterfahren
- **VirtualBox im Blick** – vorhandene VirtualBox-VMs starten, stoppen, Snapshots und Bildschirmfoto

## Installieren

In Hostwerk: **Erweiterungen → Entdecken** und „Installieren“ klicken.

Native Erweiterungen laufen als Teil von Hostwerk (eigener Server- und Oberflächen-Teil). Deshalb installiert Hostwerk sie nur aus dem offiziellen Katalog (mit Prüfsumme) oder im Entwickler-Modus.

## Daten

Jede VM liegt in einem eigenen Ordner unter `<Hostwerk>/vms/<id>/` (Platten, UEFI-Variablen, Cloud-Init-Daten, `vm.json`). Sicherungen liegen in `<Hostwerk>/vms/.backups/`. Beim Entfernen der Erweiterung wird nichts gelöscht; VirtualBox-VMs bleiben, wo VirtualBox sie ablegt.

## Entwickeln

```bash
node --test tests/*.test.js          # Tests
node build-native.js .               # Oberfläche bauen (sdk/build-native.js aus hostwerk-public)
node check.js . --strict             # dieselbe Prüfung wie der Katalog (sdk/check.js)
node tests/live/real-life.js <ordner> # Praxistest: echtes Hostwerk, QEMU, Downloads, SSH, VirtualBox (~400 MB)
node tests/live/macos.js <ordner>     # macOS-Gast: Umgebung, Apples Recovery-Image, Start bis in die Wiederherstellung (~3 GB)
```

Der Praxistest startet ein Test-Hostwerk mit dieser Erweiterung und steuert alles über dessen API: eine Debian-Cloud-VM
(Download mit Prüfsumme, SSH-Anmeldung, Gast-Agent, Bildschirm, serielle Konsole, Portweiterleitung im Betrieb,
Snapshot und Sicherung im Betrieb, sauberes Herunterfahren, Snapshot und Sicherung zurückspielen, Vorlage mit
verknüpftem Klon), eine Alpine-Installer-ISO (Tippen auf dem Bildschirm, ISO-Wechsel im Betrieb) und eine VirtualBox-VM
(Start, Bildschirmfoto, Snapshot, Übernahme in QEMU). Andere VirtualBox-VMs auf dem PC werden nie verändert – der Test
prüft nur, dass Löschen abgelehnt wird.

**Zur Engine.** QEMU nutzt WHPX unter Windows, KVM unter Linux und HVF unter macOS. WHPX kann den Arbeitsspeicher einer
laufenden VM nicht speichern; Snapshots im Betrieb sind dort Platten-Snapshots – stimmig durch das Einfrieren des
Dateisystems über den Gast-Agenten. Mit KVM/HVF/TCG können Snapshots den Arbeitsspeicher enthalten. Ein Neustart aus
dem Gast heraus bliebe unter WHPX hängen; deshalb laufen dort alle VMs mit `-no-reboot`, und Hostwerk startet QEMU von
selbst neu (die VM zeigt kurz „Startet“, dann „Läuft“).

**macOS-Gäste.** Sie brauchen KVM: unter Linux das von QEMU selbst, unter Windows ein QEMU in WSL2 – WHPX reicht dem
Gast den echten CPU-Hersteller durch, und Apples Kernel bleibt dann gleich nach dem Bootloader stehen (ausprobiert auf
einem Ryzen 7800X3D mit QEMU 11.1). Hostwerk hält dafür eine eigene WSL-Distribution `hostwerk-vms` (Alpine mit QEMU,
in `<Hostwerk>/vms/.wsl`) und fasst keine andere an. Der VM-Ordner bleibt unter Windows (QEMU erreicht ihn unter
`/mnt/<laufwerk>/…`), die Sockets sind wie immer auf 127.0.0.1 erreichbar, und Hostwerks Prozess ist `wsl.exe` – die
angezeigte CPU- und Speicherlast ist also nicht die von QEMU, und eine Weiterleitung „ins Heimnetz“ endet an WSL. WSL
hat ein eigenes Speicherlimit (standardmäßig die Hälfte des PCs): für größere VMs `memory=` unter `[wsl2]` in
`.wslconfig` erhöhen. Eine macOS-VM startet OpenCore (das Abbild des Projekts OSX-KVM, fester Commit mit fester
Prüfsumme) von einer kleinen ersten Platte; Apples Recovery-Image ist eine weitere Platte, bis man sie entfernt. Die Anmeldung mit einem Apple Account kann scheitern (App Store, iCloud – Apple prüft die Seriennummer des Macs), und Grafikbeschleunigung (Metal) gibt es nicht. Für
macOS-VMs ist die Startauflösung wählbar (getestet im Startmenü und in der macOS-Wiederherstellung); es gibt keinen Gast-Agenten, keine internen Netzwerke, keine Netzwerkbrücke, keine verschlüsselten Platten
und keinen Ton; ein Mac als Host wird nicht unterstützt. macOS reagiert nicht auf den Einschaltknopf
einer VM: „Herunterfahren“ bittet stattdessen einen kleinen launchd-Dienst in macOS darum (die VM-Seite zeigt die Zeile,
die ihn einrichtet; `GET /api/vms/<id>/macos/helper`), erreichbar über einen weitergeleiteten Port auf 127.0.0.1.
In den Tests wurde nur Sequoia installiert und betrieben.
Apples Lizenz erlaubt macOS in einer VM nur auf Apple-Hardware, und macOS 26 ist die letzte Version für Intel-/AMD-PCs.

**Skripte und andere Werkzeuge.** QMP, Gast-Agent und serielle Konsole sind QEMU-Sockets auf 127.0.0.1, die immer nur
einen Client annehmen – Hostwerk hält sie, solange eine VM läuft; ein zweites Programm bekommt dort „Verbindung
abgelehnt“ oder eine Zeitüberschreitung. Stattdessen Hostwerks API nutzen (gleiche Anmeldung wie die Seite, z. B. der
Header `x-hostwerk-key`): `POST /api/vms/<id>/guest/exec` `{ "command": "…", "timeoutMs": 60000 }` (über den
Gast-Agenten), `GET|POST /api/vms/<id>/serial`, `GET /api/vms/<id>/screen` (PNG), `POST /api/vms/<id>/type`
`{ "text": "…" }`, `POST /api/vms/<id>/combo` `{ "combo": "ctrl-alt-del" }` oder `{ "keys": ["ctrl", "alt", "t"] }`,
`GET /api/vms/<id>/clipboard?watch=1` (in der VM kopierter Text) und `POST /api/vms/<id>/clipboard` `{ "text": "…" }` (spice-vdagent in der VM, oder unter Linux der Gast-Agent mit wl-clipboard/Klipper/xclip), `…/restart`, `…/stop`, `…/reset`,
`GET /api/vms/<id>/guest/download?path=…` und `POST /api/vms/<id>/guest/upload?name=…` (die Datei als Request-Body; mit
`&dir=…` in diesen Ordner der VM). Dateien und Benutzer in der VM: `GET /api/vms/<id>/guest/files?path=…` (ein Ordner;
ohne `path` das Home des VM-Benutzers), `POST …/guest/files/mkdir` `{ "path": "…", "name": "…" }`,
`POST …/guest/files/delete` `{ "path": "…" }`, `GET …/guest/users` und `POST …/guest/password`
`{ "user": "…", "password": "…" }`. Export bei ausgeschalteter VM: `POST /api/vms/<id>/export-ova`
`{ "dest": "…\\vm.ova" }` (die ganze VM) oder `POST /api/vms/<id>/export` `{ "disk": "disk0", "format": "vdi", "dest": "…" }`
(eine Platte) – beide antworten mit einem Job.

Oberfläche in `ui/src`, Server-Teil in `server/`. Texte im Code sind Englisch, Deutsch steht in `locales/de.json`.

## Lizenz

MIT
