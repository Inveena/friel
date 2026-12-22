Unicode true
RequestExecutionLevel user
SetCompressor zlib
Name "Friel Community 0.5.4 - Windows public beta 2 (Build 20)"
OutFile "Friel-Community-0.5.4-Windows-x64-beta2.exe"
InstallDir "$LOCALAPPDATA\Friel-Build20-Beta2"
BrandingText "Inveena Limited"
LicenseText "Review the terms for Microsoft components. Select I Agree to install for your account." "I Agree"
LicenseData "Microsoft terms.txt"
LicenseForceSelection checkbox "I accept these terms for the Microsoft components."
Page license
Page instfiles
ShowInstDetails nevershow
Function .onInit
  IfSilent 0 +2
  Abort
  StrCpy $INSTDIR "$LOCALAPPDATA\Friel-Build20-Beta2"
  IfFileExists "$INSTDIR" 0 +3
  MessageBox MB_OK "This beta folder already exists. Keep or move it before installing again."
  Abort
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  StrCmp $0 1 +3
  MessageBox MB_OK "Install the Microsoft Visual C++ v14 x64 Redistributable from Microsoft first. See the Friel download page."
  Abort
FunctionEnd
Section
  SetOverwrite off
  SetOutPath "$INSTDIR"
  File /r "bundle\*"
  SetOutPath "$INSTDIR\Friel Community"
  CreateShortcut "$SMPROGRAMS\Friel Community Beta 2.lnk" "$INSTDIR\Friel Community\Friel Community.exe"
SectionEnd
