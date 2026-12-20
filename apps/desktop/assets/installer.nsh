; electron-builder includes this file from buildResources in the Windows installer.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !if "${APP_ID}" == "run.vnbot.desktop.preview"
      Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\VNBot Preview Apps\*.lnk"
      RMDir "$APPDATA\Microsoft\Windows\Start Menu\Programs\VNBot Preview Apps"
    !else
      Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\VNBot Apps\*.lnk"
      RMDir "$APPDATA\Microsoft\Windows\Start Menu\Programs\VNBot Apps"
    !endif
  ${endIf}
!macroend
