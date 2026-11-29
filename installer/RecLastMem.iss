; Inno Setup script for RecLastMem.
; Compile with: powershell -ExecutionPolicy Bypass -File scripts\build-installer.ps1
; Requires Inno Setup 6: https://jrsoftware.org/isdl.php

#define MyAppName "RecLastMem"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppPublisher "UmitEski Studio"
#define MyAppURL "https://github.com/RecLast/RecLastMem"

[Setup]
AppId={{7F1C2B54-9A2E-4C1B-8F3D-2A6E5B4C9D10}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={autopf}\RecLastMem
DefaultGroupName=RecLastMem
DisableProgramGroupPage=yes
OutputDir=..\release
OutputBaseFilename=RecLastMem-Setup-{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\RecLastMem.exe
SetupIconFile=..\app\server\assets\tray.ico

[Files]
Source: "..\release\RecLastMem\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\RecLastMem"; Filename: "wscript.exe"; Parameters: """{app}\Start-RecLastMem.vbs"""; WorkingDir: "{app}"
Name: "{group}\RecLastMem ayarları (klasör)"; Filename: "{app}"
Name: "{userstartup}\RecLastMem"; Filename: "wscript.exe"; Parameters: """{app}\Start-RecLastMem.vbs"""; WorkingDir: "{app}"

[Run]
Filename: "wscript.exe"; Parameters: """{app}\Start-RecLastMem.vbs"""; Description: "Start RecLastMem now"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{app}\Stop-RecLastMem.bat"; Flags: runhidden; RunOnceId: "StopRecLastMem"
