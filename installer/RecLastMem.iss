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
; The installer stops the service itself in CurStepChanged. Do not let Inno
; show its own close-applications page first.
CloseApplications=no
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
Name: "{group}\RecLastMem"; Filename: "{app}\RecLastMem.exe"; WorkingDir: "{app}"
Name: "{group}\RecLastMem ayarları (klasör)"; Filename: "{app}"
Name: "{userstartup}\RecLastMem"; Filename: "{app}\RecLastMem.exe"; Parameters: "--silent"; WorkingDir: "{app}"

[Run]
Filename: "{app}\RecLastMem.exe"; Description: "Start RecLastMem now"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{app}\RecLastMem.exe"; Parameters: "--stop"; Flags: runhidden; RunOnceId: "StopRecLastMem"

[Code]
// An upgrade must stop the running service before files are replaced.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Launcher: String;
  ResultCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    Launcher := ExpandConstant('{app}\RecLastMem.exe');
    if FileExists(Launcher) then
      Exec(Launcher, '--stop', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
