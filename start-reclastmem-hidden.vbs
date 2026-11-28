' Starts RecLastMem without a console window.
' The service lives in the system tray; open the dashboard from there.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = folder
shell.Run "node app\server\index.js", 0, False
