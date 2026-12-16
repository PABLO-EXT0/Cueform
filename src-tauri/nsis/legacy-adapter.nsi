; Cueform legacy Windows adapter. No old uninstaller is ever invoked.
; Current-user NSIS installations only; unsupported/ambiguous scopes fail closed.
Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WordFunc.nsh
!include x64.nsh
!include nsDialogs.nsh
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!define MAX_PATH 260
!define SLGP_RAWPATH 4
!define MUI_ICON "{{installer_icon}}"
!define MUI_UNICON "{{uninstaller_icon}}"
!define VERSION "{{version}}"
!define ROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define BINARY "agmusic.exe"
!define LINK "Cueform (legacy installation).lnk"
Name "Cueform"
OutFile "{{out_file}}"
Icon "{{installer_icon}}"
UninstallIcon "{{uninstaller_icon}}"
VIProductVersion "{{version_with_build}}"
VIAddVersionKey "ProductName" "Cueform"
VIAddVersionKey "FileDescription" "Cueform compatibility update"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Cueform contributors"
BrandingText "Cueform"
Var Product
Var TargetPath
Var TargetView
Var Count
Var Candidate
Var CandidateProduct
Var CandidateView
Var CandidateVersion
Var CurrentParent
Var OldVersion
Var PassiveMode
Var RestartMode
Var LaunchArgs
Var UpdateMode
Var Args
Var ErrorText
Var Result
Var ProtectedPath
Var Parent
Var LinkResult
Var LockRetries
; A neutral consent page avoids the stock NSIS welcome/finish artwork.
Page custom ConfirmTarget
; No directory selector: an update must use the registered installation's path.
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; From Tauri's MIT/Apache-2.0 shell.nsh IsShortcutTarget helper.
; https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/windows/nsis/includes/shell.nsh
!macro OwnedShortcut shortcut target
  StrCpy $3 0
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}", .r1)'
    ${If} $1 P<> 0
      Push "${shortcut}"
      ${IPersistFile::Load} $1 '(s, ${STGM_READ})'
      System::Alloc 520
      Pop $2
      ${IShellLink::GetPath} $0 '(.r2, ${MAX_PATH}, 0, ${SLGP_RAWPATH})'
      ${If} $2 == "${target}"
        StrCpy $3 1
      ${EndIf}
      System::Free $2
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  Push $3
!macroend

Function ConfirmTarget
  ${If} $PassiveMode == 1
    Abort
  ${EndIf}
  nsDialogs::Create 1018
  Pop $Result
  ${If} $Result == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 70u "Cueform will install or update the player in:$\r$\n$TargetPath$\r$\n$\r$\nYour library and settings stay in place. No existing player will be uninstalled."
  Pop $Result
  nsDialogs::Show
FunctionEnd

Function Reject
  DetailPrint "$ErrorText"
  ${If} $PassiveMode != 1
    IfSilent +2
      MessageBox MB_ICONSTOP|MB_OK "$ErrorText"
  ${EndIf}
  SetErrorLevel 73
  Quit
FunctionEnd

; Called for a registration in a known HKCU registry view.
Function CandidateFound
  StrCpy $0 $Candidate 1
  StrCpy $1 $Candidate 1 -1
  ${If} $0 != '$\"'
  ${OrIf} $1 != '$\"'
    StrCpy $ErrorText "The registered path is malformed. Nothing was changed."
    Call Reject
  ${EndIf}
  StrCpy $Candidate $Candidate -1 1 ; historical InstallLocation is quoted
  StrCpy $0 $Candidate 2 1
  ${If} $0 != ":\"
    StrCpy $ErrorText "Only drive-qualified local installation paths are supported. Nothing was changed."
    Call Reject
  ${EndIf}
  GetFullPathName $Candidate $Candidate
  ${GetRoot} "$Candidate" $Parent
  ${If} $Candidate == ""
  ${OrIf} $Candidate == $Parent
    StrCpy $ErrorText "The registered installation path is invalid. Nothing was changed."
    Call Reject
  ${EndIf}
  IfFileExists "$Candidate\${BINARY}" +3
    StrCpy $ErrorText "The registered player is missing. Repair its registration before updating. Nothing was changed."
    Call Reject
  ReadRegStr $Result HKCU "${ROOT}\$CandidateProduct" "UninstallString"
  ${If} $Result != '$\"$Candidate\uninstall.exe$\"'
    StrCpy $ErrorText "The installation and uninstall paths disagree. Nothing was changed."
    Call Reject
  ${EndIf}
  ReadRegStr $Result HKCU "${ROOT}\$CandidateProduct" "MainBinaryName"
  ${If} $Result != ""
  ${AndIf} $Result != "${BINARY}"
    StrCpy $ErrorText "This installation has an unsupported executable identity. Nothing was changed."
    Call Reject
  ${EndIf}
  ReadRegStr $CandidateVersion HKCU "${ROOT}\$CandidateProduct" "DisplayVersion"
  ${If} $CandidateVersion == ""
    StrCpy $ErrorText "The registered version is missing. Nothing was changed."
    Call Reject
  ${EndIf}
  ${If} $Count > 0
    ${If} $Product == $CandidateProduct
    ${AndIf} $TargetPath == $Candidate
    ${AndIf} $OldVersion == $CandidateVersion
      Return ; identical shared registry-view observation
    ${EndIf}
    StrCpy $ErrorText "More than one legacy installation is registered. Update one explicitly after resolving the registrations; this installer will not choose or uninstall either player. Nothing was changed."
    Call Reject
  ${EndIf}
  StrCpy $OldVersion $CandidateVersion
  StrCpy $Count 1
  StrCpy $Product $CandidateProduct
  StrCpy $TargetPath $Candidate
  StrCpy $TargetView $CandidateView
FunctionEnd

!macro Scan product view
  SetRegView ${view}
  ClearErrors
  EnumRegValue $Result HKCU "${ROOT}\${product}" 0
  IfErrors scan_done_${product}_${view}
  ClearErrors
  ReadRegStr $Candidate HKCU "${ROOT}\${product}" "InstallLocation"
  ${If} ${Errors}
    StrCpy $ErrorText "A legacy registration has no installation path. Nothing was changed."
    Call Reject
  ${EndIf}
  StrCpy $CandidateProduct "${product}"
  StrCpy $CandidateView "${view}"
  Call CandidateFound
  scan_done_${product}_${view}:
!macroend

!macro MachineGuard product view
  SetRegView ${view}
  ClearErrors
  EnumRegValue $Result HKLM "${ROOT}\${product}" 0
  IfErrors machine_done_${product}_${view}
  StrCpy $ErrorText "A machine-wide legacy installation exists. Use an administrator-reviewed update for that scope. Nothing was changed."
  Call Reject
  machine_done_${product}_${view}:
!macroend

!macro ProtectCueform hive view
  SetRegView ${view}
  ClearErrors
  EnumRegValue $Result ${hive} "${ROOT}\Cueform" 0
  ${IfNot} ${Errors}
    ReadRegStr $ProtectedPath ${hive} "${ROOT}\Cueform" "InstallLocation"
    StrCpy $0 $ProtectedPath 1
    StrCpy $1 $ProtectedPath 1 -1
    ${If} $0 != '$\"'
    ${OrIf} $1 != '$\"'
      StrCpy $ErrorText "An existing Cueform registration has an invalid path. Nothing was changed."
      Call Reject
    ${EndIf}
    StrCpy $ProtectedPath $ProtectedPath -1 1
    GetFullPathName $ProtectedPath $ProtectedPath
    Push $ProtectedPath
    Call GuardProtectedPath
  ${EndIf}
!macroend

Function GuardProtectedPath
  Pop $ProtectedPath
  StrLen $0 $ProtectedPath
  StrCpy $1 $TargetPath $0
  ${If} $1 == $ProtectedPath
    StrCpy $1 $TargetPath 1 $0
    ${If} $1 == ""
    ${OrIf} $1 == "\"
      StrCpy $ErrorText "The selected path overlaps an existing Cueform installation. Nothing was changed."
      Call Reject
    ${EndIf}
  ${EndIf}
  StrLen $0 $TargetPath
  StrCpy $1 $ProtectedPath $0
  ${If} $1 == $TargetPath
    StrCpy $1 $ProtectedPath 1 $0
    ${If} $1 == ""
    ${OrIf} $1 == "\"
      StrCpy $ErrorText "The selected path contains an existing Cueform installation. Nothing was changed."
      Call Reject
    ${EndIf}
  ${EndIf}
FunctionEnd

Function .onInit
  SetShellVarContext current
  StrCpy $Count 0
  ${GetParameters} $Args
  ClearErrors
  ${GetOptions} $Args "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $Args "/R" $RestartMode
  ${IfNot} ${Errors}
    StrCpy $RestartMode 1
    ClearErrors
    ${GetOptions} $Args "/ARGS" $LaunchArgs
  ${EndIf}
  ClearErrors
  ${GetOptions} $Args "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}
  !insertmacro MachineGuard AGMusic 64
  !insertmacro MachineGuard AGMusic 32
  !insertmacro MachineGuard Vesper 64
  !insertmacro MachineGuard Vesper 32
  !insertmacro MachineGuard CueformLegacy 64
  !insertmacro MachineGuard CueformLegacy 32
  !insertmacro Scan AGMusic 64
  !insertmacro Scan AGMusic 32
  !insertmacro Scan Vesper 64
  !insertmacro Scan Vesper 32
  !insertmacro Scan CueformLegacy 64
  !insertmacro Scan CueformLegacy 32
  ${If} $Count == 0
    ${If} $UpdateMode == 1
      StrCpy $ErrorText "No supported legacy installation was found. Nothing was changed."
      Call Reject
    ${EndIf}
    StrCpy $Product "CueformLegacy"
    StrCpy $TargetPath "$LOCALAPPDATA\Cueform Legacy"
    StrCpy $TargetView "64"
    IfFileExists "$TargetPath\*.*" 0 +3
      StrCpy $ErrorText "The clean-install destination is not empty. Nothing was changed."
      Call Reject
  ${EndIf}
  ; Never honor /D= over a registered destination or protected data path.
  StrCpy $INSTDIR $TargetPath
  !insertmacro ProtectCueform HKCU 64
  !insertmacro ProtectCueform HKCU 32
  !insertmacro ProtectCueform HKLM 64
  !insertmacro ProtectCueform HKLM 32
  Push "$LOCALAPPDATA\Cueform"
  Call GuardProtectedPath
  Push "$APPDATA\com.agmusic.app"
  Call GuardProtectedPath
  Push "$LOCALAPPDATA\com.agmusic.app"
  Call GuardProtectedPath
  Push "$APPDATA\com.cueform"
  Call GuardProtectedPath
  Push "$LOCALAPPDATA\com.cueform"
  Call GuardProtectedPath
  ; Reject junctions/symlinks in the destination ancestry rather than following
  ; an alias into another installation or a library directory.
  StrCpy $CurrentParent $TargetPath
  ancestry:
    System::Call 'kernel32::GetFileAttributesW(w "$CurrentParent") i.r0'
    ${If} $0 != -1
      IntOp $0 $0 & 0x400
      ${If} $0 != 0
        StrCpy $ErrorText "The install path uses a junction or symbolic link. Review it before updating. Nothing was changed."
        Call Reject
      ${EndIf}
    ${EndIf}
    ${GetParent} "$CurrentParent" $Parent
    ${If} $Parent != ""
    ${AndIf} $Parent != $CurrentParent
      StrCpy $CurrentParent $Parent
      Goto ancestry
    ${EndIf}
  ${If} $TargetView == "64"
    SetRegView 64
  ${Else}
    SetRegView 32
  ${EndIf}
  ReadRegStr $OldVersion HKCU "${ROOT}\$Product" "DisplayVersion"
  ${If} $OldVersion != ""
    ${VersionCompare} "${VERSION}" "$OldVersion" $Result
    ${If} $Result == 2
      StrCpy $ErrorText "A newer player is installed. Downgrades are disabled. Nothing was changed."
      Call Reject
    ${EndIf}
  ${EndIf}
  ; Do not overwrite a neutral shortcut that belongs to another installation.
  IfFileExists "$SMPROGRAMS\${LINK}" 0 start_link_clear
  !insertmacro OwnedShortcut "$SMPROGRAMS\${LINK}" "$INSTDIR\${BINARY}"
  Pop $LinkResult
  ${If} $LinkResult != 1
    StrCpy $ErrorText "The Cueform shortcut belongs to another installation. Nothing was changed."
    Call Reject
  ${EndIf}
  start_link_clear:
  IfFileExists "$DESKTOP\${LINK}" 0 desktop_link_clear
  !insertmacro OwnedShortcut "$DESKTOP\${LINK}" "$INSTDIR\${BINARY}"
  Pop $LinkResult
  ${If} $LinkResult != 1
    StrCpy $ErrorText "The Cueform desktop shortcut belongs to another installation. Nothing was changed."
    Call Reject
  ${EndIf}
  desktop_link_clear:
  ; A prerequisite failure never opens or removes a user's existing installation.
  SetRegView 64
  ReadRegStr $Result HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $Result == ""
    SetRegView 32
    ReadRegStr $Result HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $Result == ""
    SetRegView 32
    ReadRegStr $Result HKLM "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $Result == ""
    SetRegView 64
    ReadRegStr $Result HKLM "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $Result == ""
    StrCpy $ErrorText "Install Microsoft Edge WebView2 Runtime, then run this Cueform installer again. Nothing was changed."
    Call Reject
  ${EndIf}
  ${If} $TargetView == "64"
    SetRegView 64
  ${Else}
    SetRegView 32
  ${EndIf}
FunctionEnd

Section "Cueform"
  ; Never invoke an old uninstaller, kill the player, or remove data directories.
  IfFileExists "$INSTDIR\cueform-new-${VERSION}.exe" staging_conflict
  IfFileExists "$INSTDIR\agmusic-previous-${VERSION}.exe" staging_conflict
  IfFileExists "$INSTDIR\${BINARY}" 0 not_running
  StrCpy $LockRetries 0
  wait_for_client_exit:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${BINARY}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0'
  ${If} $0 P= -1
    ; The historical updater starts this process immediately before exiting.
    ; Wait briefly for that normal shutdown; never kill the old player.
    IntOp $LockRetries $LockRetries + 1
    ${If} $LockRetries < 40
      Sleep 250
      Goto wait_for_client_exit
    ${EndIf}
    StrCpy $ErrorText "Close the player and try the update again. Nothing was changed."
    Call Reject
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r0)'
  not_running:
  SetOutPath "$INSTDIR"
  ClearErrors
  File /oname=cueform-new-${VERSION}.exe "{{main_binary_path}}"
  IfErrors copy_failed
  IfFileExists "$INSTDIR\${BINARY}" 0 promote
  Rename "$INSTDIR\${BINARY}" "$INSTDIR\agmusic-previous-${VERSION}.exe"
  IfErrors copy_failed
  promote:
  ClearErrors
  Rename "$INSTDIR\cueform-new-${VERSION}.exe" "$INSTDIR\${BINARY}"
  IfErrors restore_old
  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteINIStr "$INSTDIR\.cueform-installation.ini" "Cueform" "Registration" "$Product"
  WriteINIStr "$INSTDIR\.cueform-installation.ini" "Cueform" "RegistryView" "$TargetView"
  WriteRegStr HKCU "${ROOT}\$Product" "DisplayName" "Cueform"
  WriteRegStr HKCU "${ROOT}\$Product" "Publisher" "Cueform"
  WriteRegStr HKCU "${ROOT}\$Product" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ROOT}\$Product" "DisplayIcon" '$\"$INSTDIR\${BINARY}$\"'
  WriteRegStr HKCU "${ROOT}\$Product" "InstallLocation" '$\"$INSTDIR$\"'
  WriteRegStr HKCU "${ROOT}\$Product" "UninstallString" '$\"$INSTDIR\uninstall.exe$\"'
  WriteRegStr HKCU "${ROOT}\$Product" "MainBinaryName" "${BINARY}"
  WriteRegDWORD HKCU "${ROOT}\$Product" "NoModify" 1
  WriteRegDWORD HKCU "${ROOT}\$Product" "NoRepair" 1
  ; Replace only shortcuts proven to target this exact executable.
  !insertmacro OwnedShortcut "$DESKTOP\$Product.lnk" "$INSTDIR\${BINARY}"
  Pop $LinkResult
  ${If} $LinkResult == 1
    Delete "$DESKTOP\$Product.lnk"
    CreateShortcut "$DESKTOP\${LINK}" "$INSTDIR\${BINARY}"
  ${EndIf}
  !insertmacro OwnedShortcut "$SMPROGRAMS\$Product.lnk" "$INSTDIR\${BINARY}"
  Pop $LinkResult
  ${If} $LinkResult == 1
    Delete "$SMPROGRAMS\$Product.lnk"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${LINK}" "$INSTDIR\${BINARY}"
  ${If} $PassiveMode == 1
    SetAutoClose true
  ${EndIf}
  SetErrorLevel 0
  Goto finished
  staging_conflict:
    StrCpy $ErrorText "A previous update staging file exists. Review it before retrying; no existing files were replaced."
    Call Reject
  copy_failed:
    StrCpy $ErrorText "Unable to stage this update. The previous executable and all user data were retained."
    Call Reject
  restore_old:
    Rename "$INSTDIR\agmusic-previous-${VERSION}.exe" "$INSTDIR\${BINARY}"
    StrCpy $ErrorText "Unable to finish this update. The previous executable was restored; user data was not changed."
    Call Reject
  finished:
SectionEnd

Function .onInstSuccess
  ${If} $RestartMode == 1
    ; Direct CreateProcess-style launch, never a shell; do not log arguments.
    Exec '$\"$INSTDIR\${BINARY}$\" $LaunchArgs'
  ${EndIf}
FunctionEnd

Function un.onInit
  SetShellVarContext current
  IfSilent 0 +3
    SetErrorLevel 73
    Quit
  ReadINIStr $Product "$INSTDIR\.cueform-installation.ini" "Cueform" "Registration"
  ReadINIStr $TargetView "$INSTDIR\.cueform-installation.ini" "Cueform" "RegistryView"
  ${If} $Product != "AGMusic"
  ${AndIf} $Product != "Vesper"
  ${AndIf} $Product != "CueformLegacy"
    Abort
  ${EndIf}
  ${If} $TargetView == "64"
    SetRegView 64
  ${ElseIf} $TargetView == "32"
    SetRegView 32
  ${Else}
    Abort
  ${EndIf}
  ReadRegStr $Result HKCU "${ROOT}\$Product" "UninstallString"
  ${If} $Result != '$\"$INSTDIR\uninstall.exe$\"'
    Abort
  ${EndIf}
FunctionEnd

Section Uninstall
  ; Explicit interactive uninstall only. Libraries/settings/backups are retained.
  Delete "$INSTDIR\${BINARY}"
  Delete "$INSTDIR\.cueform-installation.ini"
  Delete "$INSTDIR\uninstall.exe"
  DeleteRegKey HKCU "${ROOT}\$Product"
  ; No data cleanup, no recursive directory removal, no other installation touched.
SectionEnd
