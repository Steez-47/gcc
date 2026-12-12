; Windows caches icons by path. Use the ICO electron-builder renders from
; assets/icon.svg, with a fresh path even when GCC.exe is updated in place.
!macro refreshGccShortcut link
  ${If} ${FileExists} "${link}"
    CreateShortCut "${link}" "$appExe" "" "$INSTDIR\GCC-${VERSION}.ico" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x0005, t "${link}", p 0)'
  ${EndIf}
!macroend

!macro customInstall
  SetOutPath "$INSTDIR"
  File /oname=GCC-${VERSION}.ico "${MUI_ICON}"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon" "$INSTDIR\GCC-${VERSION}.ico,0"

  ; Preserve the user's choice to remove either shortcut.
  !insertmacro refreshGccShortcut "$newStartMenuLink"
  !insertmacro refreshGccShortcut "$newDesktopLink"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
