/*
 * agent-idea-win-sandbox.c
 *
 * Adapted open-source Windows AppContainer + Job Object + NTFS ACL sandbox runner
 * (inspired by Chromium sandbox/win & OpenAI Codex windows-sandbox-rs patterns).
 *
 * Usage:
 *   agent-idea-win-sandbox.exe --project <id> --workspace <dir> [--writable]
 *     [--allow-network] [--ro-mount <dir> ...] -- <command> [args...]
 */

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <userenv.h>
#include <sddl.h>
#include <aclapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "userenv.lib")

#ifndef PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES
#define PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES 0x00020009
#endif

static int grant_dir_acl(const wchar_t* path, PSID appcontainer_sid, DWORD access_mask) {
    PACL old_dacl = NULL;
    PACL new_dacl = NULL;
    PSECURITY_DESCRIPTOR sd = NULL;
    DWORD err = GetNamedSecurityInfoW(
        (LPWSTR)path,
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        NULL, NULL, &old_dacl, NULL, &sd
    );
    if (err != ERROR_SUCCESS) {
        return (int)err;
    }

    EXPLICIT_ACCESSW ea;
    ZeroMemory(&ea, sizeof(ea));
    ea.grfAccessPermissions = access_mask;
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
    ea.Trustee.ptstrName = (LPWSTR)appcontainer_sid;

    err = SetEntriesInAclW(1, &ea, old_dacl, &new_dacl);
    if (err == ERROR_SUCCESS) {
        err = SetNamedSecurityInfoW(
            (LPWSTR)path,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            NULL, NULL, new_dacl, NULL
        );
        LocalFree(new_dacl);
    }
    if (sd) LocalFree(sd);
    return (int)err;
}

static wchar_t* build_command_line(int argc, wchar_t** argv, int start_idx) {
    size_t total = 1;
    for (int i = start_idx; i < argc; i++) {
        total += wcslen(argv[i]) * 2 + 4;
    }
    wchar_t* cmd = (wchar_t*)calloc(total, sizeof(wchar_t));
    if (!cmd) return NULL;
    for (int i = start_idx; i < argc; i++) {
        if (i > start_idx) wcscat(cmd, L" ");
        int needs_quote = wcschr(argv[i], L' ') != NULL || wcschr(argv[i], L'\t') != NULL;
        if (needs_quote) wcscat(cmd, L"\"");
        wcscat(cmd, argv[i]);
        if (needs_quote) wcscat(cmd, L"\"");
    }
    return cmd;
}

int wmain(int argc, wchar_t** argv) {
    const wchar_t* project_id = L"default";
    const wchar_t* workspace = L".";
    int writable = 0;
    int allow_network = 0;
    const wchar_t* ro_mounts[32];
    int ro_count = 0;
    int cmd_start = -1;

    for (int i = 1; i < argc; i++) {
        if (wcscmp(argv[i], L"--") == 0) {
            cmd_start = i + 1;
            break;
        } else if (wcscmp(argv[i], L"--project") == 0 && i + 1 < argc) {
            project_id = argv[++i];
        } else if (wcscmp(argv[i], L"--workspace") == 0 && i + 1 < argc) {
            workspace = argv[++i];
        } else if (wcscmp(argv[i], L"--writable") == 0) {
            writable = 1;
        } else if (wcscmp(argv[i], L"--allow-network") == 0) {
            allow_network = 1;
        } else if (wcscmp(argv[i], L"--ro-mount") == 0 && i + 1 < argc) {
            if (ro_count < 32) ro_mounts[ro_count++] = argv[++i];
        }
    }

    if (cmd_start < 0 || cmd_start >= argc) {
        fwprintf(stderr, L"Usage: agent-idea-win-sandbox.exe --project <id> --workspace <dir> [--writable] [--allow-network] [--ro-mount <dir>] -- <cmd> [args...]\n");
        return 2;
    }

    wchar_t container_name[128];
    _snwprintf(container_name, 128, L"agentidea.sbx.%s", project_id);

    PSID appcontainer_sid = NULL;
    HRESULT hr = CreateAppContainerProfile(
        container_name,
        L"Agent Idea Project Sandbox",
        L"Per-project isolated AppContainer sandbox",
        NULL,
        0,
        &appcontainer_sid
    );
    if (hr == HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)) {
        hr = DeriveAppContainerSidFromAppContainerName(container_name, &appcontainer_sid);
    }
    if (FAILED(hr) || !appcontainer_sid) {
        fwprintf(stderr, L"APPCONTAINER_INIT_FAILED: 0x%08lx\n", (unsigned long)hr);
        return 3;
    }

    // Grant workspace ACL (read-write only when --writable is passed, else read-only)
    DWORD ws_access = writable ? (FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE)
                               : (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE);
    grant_dir_acl(workspace, appcontainer_sid, ws_access);

    // Grant strictly read-only ACL on skill/reference mounts
    for (int i = 0; i < ro_count; i++) {
        grant_dir_acl(ro_mounts[i], appcontainer_sid, FILE_GENERIC_READ | FILE_GENERIC_EXECUTE);
    }

    // Bind process tree to a Job Object that kills all children when parent/handle closes
    HANDLE job = CreateJobObjectW(NULL, NULL);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
        ZeroMemory(&jeli, sizeof(jeli));
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    SID_AND_ATTRIBUTES cap_attrs[1];
    DWORD cap_count = 0;
    PSID inet_sid = NULL;
    if (allow_network) {
        DWORD sid_size = SECURITY_MAX_SID_SIZE;
        inet_sid = LocalAlloc(LPTR, sid_size);
        if (inet_sid && CreateWellKnownSid(WinCapabilityInternetClientSid, NULL, inet_sid, &sid_size)) {
            cap_attrs[0].Sid = inet_sid;
            cap_attrs[0].Attributes = SE_GROUP_ENABLED;
            cap_count = 1;
        }
    }

    SECURITY_CAPABILITIES sec_caps;
    ZeroMemory(&sec_caps, sizeof(sec_caps));
    sec_caps.AppContainerSid = appcontainer_sid;
    sec_caps.Capabilities = cap_count > 0 ? cap_attrs : NULL;
    sec_caps.CapabilityCount = cap_count;

    SIZE_T attr_size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &attr_size);
    LPPROC_THREAD_ATTRIBUTE_LIST attr_list = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attr_size);
    if (!attr_list || !InitializeProcThreadAttributeList(attr_list, 1, 0, &attr_size)) {
        fwprintf(stderr, L"ATTR_LIST_INIT_FAILED\n");
        return 4;
    }

    if (!UpdateProcThreadAttribute(
            attr_list,
            0,
            PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
            &sec_caps,
            sizeof(sec_caps),
            NULL,
            NULL)) {
        fwprintf(stderr, L"UPDATE_SECURITY_CAPS_FAILED\n");
        return 5;
    }

    STARTUPINFOEXW siex;
    ZeroMemory(&siex, sizeof(siex));
    siex.StartupInfo.cb = sizeof(siex);
    siex.lpAttributeList = attr_list;

    PROCESS_INFORMATION pi;
    ZeroMemory(&pi, sizeof(pi));

    wchar_t* cmdline = build_command_line(argc, argv, cmd_start);
    BOOL ok = CreateProcessW(
        NULL,
        cmdline,
        NULL,
        NULL,
        FALSE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED,
        NULL,
        workspace,
        &siex.StartupInfo,
        &pi
    );

    DWORD exit_code = 1;
    if (!ok) {
        fwprintf(stderr, L"CREATE_PROCESS_IN_APPCONTAINER_FAILED: %lu\n", GetLastError());
    } else {
        if (job) AssignProcessToJobObject(job, pi.hProcess);
        ResumeThread(pi.hThread);
        WaitForSingleObject(pi.hProcess, INFINITE);
        GetExitCodeProcess(pi.hProcess, &exit_code);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }

    DeleteProcThreadAttributeList(attr_list);
    HeapFree(GetProcessHeap(), 0, attr_list);
    if (cmdline) free(cmdline);
    if (inet_sid) LocalFree(inet_sid);
    if (job) CloseHandle(job);
    FreeSid(appcontainer_sid);
    return (int)exit_code;
}
