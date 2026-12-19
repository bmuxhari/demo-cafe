' Kaapi KOT: runs kaapi-kot.exe with no window, and starts it again 10 seconds after it stops.
' It stops for good when stop.flag is in this folder (uninstall.bat), when kaapi-kot.env is missing the print key (2),
' or when Kaapi KOT is already running (3). What it does is written to kot-log.txt.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
Do
  If fso.FileExists(dir & "\stop.flag") Then Exit Do
  code = sh.Run("""" & dir & "\kaapi-kot.exe""", 0, True)
  If code = 2 Or code = 3 Then Exit Do
  WScript.Sleep 10000
Loop
