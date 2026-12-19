KAAPI KOT - kitchen printing for the cafe computer
==================================================

Kaapi KOT prints every order on the kitchen printers (KOT for food, BOT for beverages) and the bills
when staff press "Print on BOT" in the admin. It runs in the background on this computer, with no window.

This computer must be:
  - switched on while the cafe is open
  - on the same Wi-Fi / network as the printers
  - connected to the internet
If it is off, ordering still works. Tickets ordered in the last 12 hours print once it is back on.


SETTING IT UP (once)
--------------------
1. Copy this KaapiKOT folder to C:\KaapiKOT
   (if it came as a .zip: right-click the zip > Properties > tick Unblock > OK, then Extract All).
2. In the admin, as the owner: Settings > Kitchen printers > Print key > Make a print key.
   The key is shown only once. Copy it.
3. Here, right-click kaapi-kot.env > Open with > Notepad.
   Paste the key after  KOT_PRINT_KEY=  (no spaces), so the line looks like
   KOT_PRINT_KEY=kpk_1a2b3c...
   Save and close Notepad.
4. Double-click install.bat. It starts Kaapi KOT now and every time this computer starts.
   If Windows says "Windows protected your PC": click More info > Run anyway.
5. Check: in the admin, Settings > Kitchen printers shows the print key "last seen" a moment ago,
   and "Print a test" on a printer prints a test ticket.

Never send the print key by WhatsApp or email. Type or paste it only on this computer.


EVERY DAY
---------
Nothing to do. Switch the computer on; Kaapi KOT starts by itself.


IF TICKETS STOP PRINTING
------------------------
1. Double-click show-log.bat. It says whether Kaapi KOT is running, and the last things it did.
     "isn't taking tickets"            the printer is off, out of paper, or not on the network.
                                       Fix the printer; the tickets print by themselves after.
     "the print key is wrong or ..."   make a new print key in the admin and do steps 3 and 4 again.
     "can't reach" / fetch failed      this computer has no internet.
2. Not running? Double-click install.bat.
3. Still not printing? Restart this computer.


OTHER THINGS
------------
  Printers (add, change IP address, switch off) are changed in the admin, not here.
  To stop Kaapi KOT on this computer: double-click uninstall.bat (install.bat starts it again).
  If this computer is lost or someone else has the key: in the admin, Make a new key (the old one stops at once).
  A new kaapi-kot.exe (when the printing itself is changed): run uninstall.bat, replace kaapi-kot.exe,
  run install.bat. kaapi-kot.env and the key stay as they are.

Files
  kaapi-kot.exe     the print helper
  kaapi-kot.env     its settings: the print key
  install.bat       start it, and start it with Windows
  uninstall.bat     stop it, and don't start it with Windows
  show-log.bat      is it running, and what it did
  start-hidden.vbs  used by install.bat: runs it with no window, restarts it if it stops
  kot-log.txt       what it did (made when it runs)
