; Pemasang KlikDo untuk Windows. Dipasang per pengguna, jadi tidak perlu kata sandi admin.
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{6B0C2D5E-6F0B-4C0E-9A53-1E7F6C1D9A42}
AppName=KlikDo
AppVersion={#AppVersion}
AppPublisher=KlikDo
AppPublisherURL=https://ocr-scanner-rho.vercel.app
DefaultDirName={localappdata}\Programs\KlikDo
DisableProgramGroupPage=yes
DisableDirPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
MinVersion=10.0
OutputDir=..\dist
OutputBaseFilename=KlikDo-Setup
SetupIconFile=..\KlikDo\klikdo.ico
UninstallDisplayIcon={app}\KlikDo.exe
UninstallDisplayName=KlikDo
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
CloseApplications=force

[Files]
Source: "..\dist\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\dist\MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NeedsWebView2

[Icons]
Name: "{userprograms}\KlikDo"; Filename: "{app}\KlikDo.exe"
Name: "{userdesktop}\KlikDo"; Filename: "{app}\KlikDo.exe"

[Registry]
; Browser memakai alamat ini untuk kembali ke KlikDo setelah login Google
Root: HKCU; Subkey: "Software\Classes\com.klikdo.scanner"; ValueType: string; ValueData: "URL:KlikDo"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\com.klikdo.scanner"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\com.klikdo.scanner\DefaultIcon"; ValueType: string; ValueData: "{app}\KlikDo.exe,0"
Root: HKCU; Subkey: "Software\Classes\com.klikdo.scanner\shell\open\command"; ValueType: string; ValueData: """{app}\KlikDo.exe"" ""%1"""

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Memasang komponen Microsoft WebView2..."; Check: NeedsWebView2
Filename: "{app}\KlikDo.exe"; Description: "Buka KlikDo"; Flags: nowait postinstall skipifsilent

[Code]
const
  WebView2Key = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasVersion(Root: Integer; Key: String): Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(Root, Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0');
end;

function NeedsWebView2: Boolean;
begin
  Result := not (HasVersion(HKLM, 'SOFTWARE\WOW6432Node\' + WebView2Key)
    or HasVersion(HKLM, 'SOFTWARE\' + WebView2Key)
    or HasVersion(HKCU, 'Software\' + WebView2Key));
end;
