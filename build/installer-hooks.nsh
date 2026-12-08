; Tarkov Companion installer hooks (Tauri NSIS).
; The app keeps its data in %APPDATA%\tarkov-yardimci (progress, settings, backups, cache, logs), not in the
; bundle-id folder Tauri's "Delete the application data" box clears. When the user ticks that box on uninstall
; (never during an update), this folder is removed too. Unticked (the default), the data stays for a reinstall.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RMDir /r "$APPDATA\tarkov-yardimci"
  ${EndIf}
!macroend
