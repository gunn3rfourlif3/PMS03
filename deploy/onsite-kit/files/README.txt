LOCARE - ON-SITE INSTALL KIT
============================

This folder installs Locare on one Windows machine. It contains the finished
product only (Docker images) and the agency's data. There is no source code.

What the machine needs
  - Windows 10/11 with virtualisation enabled
  - Docker Desktop (docker.com). It may ask to reboot the first time.
  - 16 GB RAM recommended, about 10 GB free disk

Install (first time)
  1. Install Docker Desktop, open it, wait for "Engine running".
  2. Open this folder in PowerShell and run:
        powershell -ExecutionPolicy Bypass -File .\install.ps1
  3. When it says "Installed", the USB can be removed.

Every day
  Start:    C:\Locare\start.ps1      (right-click > Run with PowerShell)
  Stop:     C:\Locare\stop.ps1
  Back up:  C:\Locare\backup.ps1     then copy C:\Locare\backups off this machine

Using it
  Back office:   http://localhost   (other office PCs: http://<this machine's name>)
  Sign-in codes: http://localhost:8025   (emails land here, on this machine only)

Updating
  Run update.ps1 from the NEW kit. It backs up first, keeps the data and keys.

Keep safe
  .env holds this install's keys. Anyone with it and the database can read the
  owners' bank details. Do not leave this USB with anyone.

Problems
  "Port 80 is in use": set HTTP_PORT=8080 in C:\Locare\.env, run start.ps1,
  then use http://localhost:8080.
  Anything else: docker compose -p locare logs api
