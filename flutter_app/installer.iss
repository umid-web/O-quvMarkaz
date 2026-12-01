[Setup]
AppId={{3C0B6A52-8C1B-4E0E-9B55-5D3A7E1F9A40}
AppName=Umidjon O'quv Markaz
AppVersion=1.0.1
DefaultDirName={localappdata}\UmidjonOquvMarkaz
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force
OutputDir={#OutDir}
OutputBaseFilename=umidjon-oquv-markaz
SetupIconFile=windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\umidjon_oquv_markaz.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Umidjon O'quv Markaz"; Filename: "{app}\umidjon_oquv_markaz.exe"
Name: "{autodesktop}\Umidjon O'quv Markaz"; Filename: "{app}\umidjon_oquv_markaz.exe"

[Run]
Filename: "{app}\umidjon_oquv_markaz.exe"; Flags: nowait postinstall skipifsilent; Description: "Dasturni ochish"
