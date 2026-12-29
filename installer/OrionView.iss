; The Windows installer, built with Inno Setup 7:
;
;   ISCC.exe /DAppVersion=1.2.3 /DStage=C:\folder installer\OrionView.iss
;
; Stage is a folder with the app as users get it, plus node_modules and Node.js in "runtime".
; stage.sh makes that folder. GitHub builds OrionView-Setup.exe and tries it with test.ps1
; (.github/workflows/checks.yml).
;
; It installs for one user, in a folder that user may write to. So it needs no administrator
; password, and the app can go on updating itself. After such an update, the version in the
; Windows list of apps stays the one that was installed.

#ifndef AppVersion
  #error Give the version: /DAppVersion=1.2.3
#endif
#ifndef Stage
  #error Give the folder with the app: /DStage=C:\folder
#endif

[Setup]
; Never change AppId: Windows uses it to see that a newer installer is the same program
AppId={{7A3C1E52-9D46-4B0F-8E27-5C61F0B9D3A8}
AppName=OrionView
AppVersion={#AppVersion}
AppVerName=OrionView {#AppVersion}
AppPublisher=Orion Digital Tz
AppPublisherURL=https://github.com/iphenelist/OrionView
AppSupportURL=https://wa.me/255786540517
AppCopyright=© 2026 Orion Digital Tz
VersionInfoVersion={#AppVersion}
SetupArchitecture=x64
MinVersion=10.0
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\OrionView
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
CloseApplications=no
UninstallDisplayName=OrionView
UninstallDisplayIcon={app}\public\assets\icon.ico
SetupIconFile={#Stage}\public\assets\icon.ico
WizardStyle=modern
WizardImageFile=wizard.png
WizardSmallImageFile=wizard-small.png
Compression=lzma2/max
SolidCompression=yes
OutputBaseFilename=OrionView-Setup

[Messages]
FinishedLabel=OrionView is on this computer. Next time, open it with its icon on the desktop or in the Start menu.%n%nThe first time you open it, PowerPoint support downloads by itself (about 375 MB). The Bible and songs work without internet.

[InstallDelete]
; Files of an older version must not mix with the new ones
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\update"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; The same icons that shortcut.js makes, so there is never a second one
Name: "{userdesktop}\OrionView"; Filename: "{app}\setup_windows.bat"; Parameters: "icon"; WorkingDir: "{app}"; IconFilename: "{app}\public\assets\icon.ico"; Comment: "Bible verses, songs and PowerPoint for church"; Flags: runminimized
Name: "{userprograms}\OrionView"; Filename: "{app}\setup_windows.bat"; Parameters: "icon"; WorkingDir: "{app}"; IconFilename: "{app}\public\assets\icon.ico"; Comment: "Bible verses, songs and PowerPoint for church"; Flags: runminimized

[Code]
const
  ControlPage = 'http://localhost:3000/control.html';
  QuitAddress = 'http://localhost:3000/api/quit';

function Ask(const Method, Address: String; var Answer: String): Boolean;
var
  Http: Variant;
begin
  Result := False;
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(2000, 2000, 3000, 3000);
    Http.Open(Method, Address, False);
    Http.Send('');
    Answer := Http.ResponseText;
    Result := Http.Status = 200;
  except
  end;
end;

function IsRunning: Boolean;
var
  Page: String;
begin
  Result := Ask('GET', ControlPage, Page) and (Pos('<title>OrionView Control Panel</title>', Page) > 0);
end;

{ Its files are in use while it runs. Returns False if it is still open afterwards. }
function QuitApp: Boolean;
var
  Answer: String;
  Tries: Integer;
begin
  Ask('POST', QuitAddress, Answer);
  for Tries := 1 to 20 do begin
    Sleep(500);
    if not IsRunning then begin
      Sleep(1500); { the background part closes just after the server }
      Result := True;
      Exit;
    end;
  end;
  Result := False;
end;

var
  OpenBox: TNewCheckBox;

procedure InitializeWizard;
begin
  OpenBox := TNewCheckBox.Create(WizardForm);
  OpenBox.Parent := WizardForm.FinishedPage;
  OpenBox.Caption := 'Open OrionView';
  OpenBox.Checked := True;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID <> wpFinished then
    Exit;
  OpenBox.Left := WizardForm.FinishedLabel.Left;
  OpenBox.Top := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(12);
  OpenBox.Width := WizardForm.FinishedLabel.Width;
  OpenBox.Height := ScaleY(20);
end;

{ Starts the app while this window is still there, so the user sees that something happens, and
  also when it goes wrong. Uses Node.js directly: the setup file would need PowerShell first. }
function NextButtonClick(CurPageID: Integer): Boolean;
var
  App: String;
  Code: Integer;
begin
  Result := True;
  if (CurPageID <> wpFinished) or WizardSilent or not OpenBox.Checked then
    Exit;
  App := ExpandConstant('{app}');
  OpenBox.Enabled := False;
  OpenBox.Caption := 'Opening OrionView. The first time can take a minute...';
  WizardForm.NextButton.Enabled := False;
  if not Exec(App + '\runtime\node.exe', 'run.js start', App, SW_HIDE, ewWaitUntilTerminated, Code) then
    MsgBox('OrionView could not start: ' + SysErrorMessage(Code), mbError, MB_OK)
  else if not IsRunning then
    MsgBox('OrionView could not start. To see why, open this file:' + #13#10 + App + '\orionview.log', mbError, MB_OK)
  else if not ShellExec('open', ControlPage, '', '', SW_SHOWNORMAL, ewNoWait, Code) then
    MsgBox('OrionView is running. Open this address in your browser:' + #13#10 + ControlPage, mbInformation, MB_OK);
end;

function MayQuit(const Question: String): Boolean;
begin
  Result := SuppressibleMsgBox(Question, mbConfirmation, MB_OKCANCEL, IDOK) = IDOK;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not IsRunning then
    Exit;
  if not MayQuit('OrionView is open. Setup will close it and clear the projector screen.') then
    Result := 'OrionView is still open. Close it with its Quit button, then run this again.'
  else if not QuitApp then
    Result := 'OrionView could not be closed. Close it with its Quit button, then run this again.';
end;

{ Called after the user confirmed the removal, and before any file is deleted }
procedure QuitBeforeUninstall;
begin
  if not IsRunning then
    Exit;
  if not MayQuit('OrionView is open. It will be closed now, and the projector screen cleared.') then
    Abort;
  if not QuitApp then begin
    SuppressibleMsgBox('OrionView could not be closed. Close it with its Quit button, then try again.', mbError, MB_OK, IDOK);
    Abort;
  end;
end;

{ Empties a folder, except for the names in Keep, written as '|name|name|' }
procedure DeleteAllBut(const Folder, Keep: String);
var
  Found: TFindRec;
begin
  if not FindFirst(Folder + '\*', Found) then
    Exit;
  try
    repeat
      if (Found.Name <> '.') and (Found.Name <> '..') and (Pos('|' + Lowercase(Found.Name) + '|', Keep) = 0) then
        DelTree(Folder + '\' + Found.Name, Found.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0, True, True);
    until not FindNext(Found);
  finally
    FindClose(Found);
  end;
end;

{ Updates and LibreOffice add files that the uninstaller does not know about }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  App: String;
begin
  if CurUninstallStep = usAppMutexCheck then
    QuitBeforeUninstall;
  if CurUninstallStep <> usPostUninstall then
    Exit;
  App := ExpandConstant('{app}');
  if CompareText(ExtractFileName(App), 'OrionView') <> 0 then
    Exit; { installed in another place with /DIR: only the files that Setup put there go away }

  if (DirExists(App + '\public\uploads') or DirExists(App + '\presentations')) and
     (SuppressibleMsgBox('Do you also want to delete your own backgrounds, PowerPoint files and settings?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDNO) then begin
    DeleteAllBut(App, '|public|presentations|songs|settings.json|');
    DeleteAllBut(App + '\public', '|uploads|');
    DeleteAllBut(App + '\songs', '|tzr|');
    RemoveDir(App + '\public');
    RemoveDir(App + '\songs');
  end else
    DelTree(App, True, True, True);
end;
