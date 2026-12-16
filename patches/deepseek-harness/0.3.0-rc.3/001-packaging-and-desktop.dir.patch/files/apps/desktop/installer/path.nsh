Var InstallerPath
Var InstallerError
; Reject reparse points along the selected path before any write or cleanup.
!macro InstallerValidatePathFunction PREFIX
Function ${PREFIX}InstallerValidatePath
    StrCpy $InstallerError "$(INSTALLER_PATH_INVALID)"
    StrLen $0 $InstallerPath
    ${If} $0 < 4
    ${OrIf} $0 > 180
        Return
    ${EndIf}
    StrCpy $0 $InstallerPath 2 1
    ${If} $0 != ":\"
        Return
    ${EndIf}
    StrCpy $0 $InstallerPath 3
    System::Call 'kernel32::GetDriveTypeW(w r0) i.r1'
    ${If} $1 != 3
        Return
    ${EndIf}
    StrCpy $1 3
    ${Do}
        StrCpy $0 $InstallerPath 1 $1
        ${If} $0 == ""
            ${ExitDo}
        ${EndIf}
        ${If} $0 == ':'
        ${OrIf} $0 == '*'
        ${OrIf} $0 == '?'
        ${OrIf} $0 == '"'
        ${OrIf} $0 == '<'
        ${OrIf} $0 == '>'
        ${OrIf} $0 == '|'
        ${OrIf} $0 == '/'
        ${OrIf} $0 == '$\r'
        ${OrIf} $0 == '$\n'
        ${OrIf} $0 == '$\t'
            Return
        ${EndIf}
        IntOp $1 $1 + 1
    ${Loop}
    StrCpy $2 $InstallerPath
    ${Do}
        StrLen $0 $2
        ${If} $0 <= 3
            ${ExitDo}
        ${EndIf}
        ${GetFileName} $2 $3
        StrCpy $0 $3 1 -1
        ${If} $3 == ""
        ${OrIf} $0 == "."
        ${OrIf} $0 == " "
            Return
        ${EndIf}
        ; Windows reserves device names even when they have an extension.
        StrCpy $5 ""
        StrCpy $6 0
        ${Do}
            StrCpy $0 $3 1 $6
            ${If} $0 == ""
            ${OrIf} $0 == "."
                ${ExitDo}
            ${EndIf}
            StrCpy $5 "$5$0"
            IntOp $6 $6 + 1
        ${Loop}
        ${If} $5 == "CON"
        ${OrIf} $5 == "PRN"
        ${OrIf} $5 == "AUX"
        ${OrIf} $5 == "NUL"
            Return
        ${EndIf}
        StrCpy $0 $5 3
        ${If} $0 == "COM"
        ${OrIf} $0 == "LPT"
            StrLen $0 $5
            StrCpy $5 $5 1 3
            ${If} $0 == 4
            ${AndIf} $5 >= 1
            ${AndIf} $5 <= 9
                Return
            ${EndIf}
        ${EndIf}
        System::Call 'kernel32::GetFileAttributesW(w r2) i.r0'
        ${If} $0 != -1
            IntOp $1 $0 & 0x400
            IntOp $0 $0 & 0x10
            ${If} $1 != 0
            ${OrIf} $0 == 0
                Return
            ${EndIf}
        ${EndIf}
        ${If} $2 == $WINDIR
        ${OrIf} $2 == $PROGRAMFILES32
        ${OrIf} $2 == $PROGRAMFILES64
        ${OrIf} $2 == $PROFILE
        ${OrIf} $2 == $LOCALAPPDATA
            ; Ancestors PROFILE and LOCALAPPDATA are allowed; the selected directory itself is not.
            ${If} $2 == $WINDIR
            ${OrIf} $2 == $PROGRAMFILES32
            ${OrIf} $2 == $PROGRAMFILES64
            ${OrIf} $2 == $InstallerPath
                Return
            ${EndIf}
        ${EndIf}
        ${GetParent} $2 $2
    ${Loop}
    System::Call 'kernel32::GetFullPathNameW(w "$InstallerPath", i ${NSIS_MAX_STRLEN}, w .r4, p 0) i.r0'
    ; Repeated trailing separators can normalize to a drive root.
    ${If} $0 < 4
    ${OrIf} $0 >= ${NSIS_MAX_STRLEN}
        Return
    ${EndIf}
    StrCpy $InstallerPath $4
    StrCpy $InstallerError ""
FunctionEnd
!macroend
!insertmacro InstallerValidatePathFunction ""

!macro InstallerProbeFailure OP PATH CODE
    ; FormatMessage uses the Windows display language for the actual filesystem error.
    System::Call 'kernel32::FormatMessageW(i 0x1200, p 0, i ${CODE}, i 0, w .r9, i ${NSIS_MAX_STRLEN}, p 0)'
    StrCpy $InstallerError "$INSTDIR$\r$\n${OP}: ${PATH}$\r$\n$9 (Win32 ${CODE})"
!macroend

; A new installation requires an empty directory; updates require the registered executable.
Function InstallerPreflight
    Call InstallerValidatePath
    ${If} $InstallerError != ""
        Return
    ${EndIf}
    StrCpy $INSTDIR $InstallerPath
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $0 != $INSTDIR
    ${OrIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        FindFirst $0 $1 "$INSTDIR\*.*"
        ${DoWhile} $1 != ""
            ${If} $1 != "."
            ${AndIf} $1 != ".."
                FindClose $0
                StrCpy $InstallerError "$(INSTALLER_PATH_OWNERSHIP)"
                Return
            ${EndIf}
            FindNext $0 $1
        ${Loop}
        FindClose $0
    ${EndIf}
    ; The installer stages a new sibling directory, even for an existing destination.
    ; Test beneath the closest existing parent. Drive roots can allow creating
    ; directories while denying creation of loose files.
    ${GetParent} $INSTDIR $2
    ${Do}
        StrLen $0 $2
        ${If} $0 == 2
            StrCpy $2 "$2\"
        ${EndIf}
        System::Call 'kernel32::GetFileAttributesW(w r2) i.r0 ?e'
        Pop $5
        ${If} $0 != -1
            ${ExitDo}
        ${EndIf}
        StrLen $0 $2
        ${If} $0 <= 3
            !insertmacro InstallerProbeFailure "GetFileAttributesW" $2 $5
            Return
        ${EndIf}
        ${If} $5 != 2
        ${AndIf} $5 != 3
            !insertmacro InstallerProbeFailure "GetFileAttributesW" $2 $5
            Return
        ${EndIf}
        ${GetParent} $2 $2
    ${Loop}
    System::Call 'kernel32::GetDiskFreeSpaceExW(w r2, *l .r0, p 0, p 0) i.r1 ?e'
    Pop $5
    ${If} $1 == 0
        !insertmacro InstallerProbeFailure "GetDiskFreeSpaceExW" $2 $5
        Return
    ${EndIf}
    IntOp $1 ${APP_64_UNPACKED_SIZE} + 65536
    System::Int64Op $1 * 1024
    Pop $1
    System::Int64Op $0 < $1
    Pop $0
    ${If} $0 != 0
        StrCpy $InstallerError "$(INSTALLER_DISK_SPACE)"
        Return
    ${EndIf}

    System::Call 'ole32::CoCreateGuid(g .r3) i.r0'
    ${If} $0 != 0
        StrCpy $InstallerError "$INSTDIR$\r$\nCoCreateGuid (HRESULT $0)"
        Return
    ${EndIf}
    ; GetParent returns "C:" for a drive root; join with exactly one separator.
    StrLen $0 $2
    ${If} $0 == 3
        StrCpy $2 $2 2
    ${EndIf}
    StrCpy $4 "$2\.night-cruising-$3"
    System::Call 'kernel32::CreateDirectoryW(w r4, p 0) i.r0 ?e'
    Pop $5
    ${If} $0 == 0
        !insertmacro InstallerProbeFailure "CreateDirectoryW" $4 $5
        Return
    ${EndIf}
    ; CREATE_NEW and DELETE_ON_CLOSE keep the probe exclusive and self-cleaning.
    StrCpy $3 "$4\write.tmp"
    System::Call 'kernel32::CreateFileW(w r3, i 0x40010000, i 0, p 0, i 1, i 0x04000100, p 0) p.r6 ?e'
    Pop $5
    ${If} $6 == -1
        !insertmacro InstallerProbeFailure "CreateFileW" $3 $5
    ${Else}
        System::Call 'kernel32::WriteFile(p r6, w "x", i 1, *i .r7, p 0) i.r0 ?e'
        Pop $5
        ${If} $0 == 0
            !insertmacro InstallerProbeFailure "WriteFile" $3 $5
        ${EndIf}
        System::Call 'kernel32::CloseHandle(p r6)'
    ${EndIf}
    System::Call 'kernel32::RemoveDirectoryW(w r4) i.r0 ?e'
    Pop $5
    ${If} $0 == 0
    ${AndIf} $InstallerError == ""
        !insertmacro InstallerProbeFailure "RemoveDirectoryW" $4 $5
    ${EndIf}
FunctionEnd
