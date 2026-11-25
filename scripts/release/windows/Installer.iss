[Setup]
AppId={{8A7B4E80-A650-4D47-9D05-8D4D7F13E67E}
AppName=codexhost
AppVersion={#ProductVersion}
AppPublisher=codexhost
DefaultDirName={localappdata}\Programs\codexhost
DefaultGroupName=codexhost
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
WizardImageFile=wizard-banner.bmp
WizardSmallImageFile=wizard-small.bmp
WizardImageStretch=yes
UninstallDisplayName=codexhost
SetupIconFile=..\..\..\crates\launcher\assets\codexhost.ico
UninstallDisplayIcon={app}\bin\codexhost-start.exe

#if Architecture == "x64"
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#else
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#endif

[Files]
; Includes libexec\codexhost-shell.exe when present in the payload.
Source: "{#PayloadRoot}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userdesktop}\codexhost"; Filename: "{app}\bin\codexhost-start.exe"; WorkingDir: "{app}"
Name: "{userprograms}\codexhost"; Filename: "{app}\bin\codexhost-start.exe"; WorkingDir: "{app}"

[Dirs]
Name: "{app}"

[UninstallRun]
Filename: "{app}\bin\codexhost.exe"; Parameters: "stop"; Flags: runhidden; RunOnceId: "StopCodexhostServices"
Filename: "{app}\bin\codexhost.exe"; Parameters: "autostart off"; Flags: runhidden; RunOnceId: "DisableCodexhostAutostart"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Messages]
UninstalledAll=%1 was successfully removed from your computer.

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';
  { Stop a running previous installation before the file-in-use check. A missing
    executable is a fresh install and needs no shutdown. }
  if FileExists(ExpandConstant('{app}\bin\codexhost.exe')) then
  begin
    try
      if not ExecAndLogOutput(
        ExpandConstant('{app}\bin\codexhost.exe'),
        'stop',
        ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode, nil) then
        Result := 'Could not stop the running codexhost installation: ' + SysErrorMessage(ResultCode)
      else if ResultCode <> 0 then begin
        Log(Format('codexhost stop failed with exit code %d', [ResultCode]));
        Result := 'Could not close the running codexhost installation. Close codexhost and try again.';
      end;
    except
      Result := 'Could not prepare codexhost installation: ' + GetExceptionMessage;
    end;
  end;
end;
