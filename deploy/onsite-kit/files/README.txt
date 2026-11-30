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

Sending real email (sign-in codes to staff, invoices and quotes to tenants)
  Out of the box every email lands in Mailpit (http://localhost:8025), on this
  machine only. To send through the agency's own mail server:
    1. Open C:\Locare\.env in Notepad and fill in:
         SMTP_HOST=   the outgoing server, e.g. smtp.office365.com
         SMTP_PORT=   587 (or 465)
         SMTP_USER=   the mailbox it signs in as
         SMTP_PASS=   its password or app password (write any $ as $$)
         SMTP_FROM=   the address mail is sent from (usually the same mailbox)
    2. Run stop.ps1, then start.ps1.
    3. Run:  powershell -ExecutionPolicy Bypass -File C:\Locare\test-email.ps1 -To you@example.com
       It says OK or tells you what the server refused.
  Only do this with real tenant data loaded: with demo data, invoices would go
  to made-up addresses. To go back to Mailpit, empty SMTP_HOST and restart.

Updating
  Run update.ps1 from the NEW kit. It backs up first, keeps the data and keys.

Keep safe
  .env holds this install's keys. Anyone with it and the database can read the
  owners' bank details. Do not leave this USB with anyone.

Problems
  "Port 80 is in use": set HTTP_PORT=8080 in C:\Locare\.env, run start.ps1,
  then use http://localhost:8080.
  Anything else: docker compose -p locare logs api
