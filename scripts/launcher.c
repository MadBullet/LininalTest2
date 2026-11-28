#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#include "embedded_payload.h"

static int file_exists_a(const char *path) {
    DWORD attr = GetFileAttributesA(path);
    return (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY));
}

static void launch_app_window(const char *url) {
    const char *env_names[] = {
        "ProgramFiles(x86)",
        "ProgramFiles",
        "LocalAppData"
    };
    const char *rel_paths[] = {
        "\\Microsoft\\Edge\\Application\\msedge.exe",
        "\\Google\\Chrome\\Application\\chrome.exe"
    };

    char browser_path[MAX_PATH * 2];
    int found = 0;

    for (int r = 0; r < 2 && !found; r++) {
        for (int e = 0; e < 3 && !found; e++) {
            char base[MAX_PATH];
            DWORD n = GetEnvironmentVariableA(env_names[e], base, sizeof(base));
            if (n > 0 && n < sizeof(base)) {
                snprintf(browser_path, sizeof(browser_path), "%s%s", base, rel_paths[r]);
                if (file_exists_a(browser_path)) {
                    found = 1;
                }
            }
        }
    }

    if (found) {
        char temp_dir[MAX_PATH];
        DWORD tn = GetTempPathA(sizeof(temp_dir), temp_dir);
        if (tn == 0 || tn >= sizeof(temp_dir)) {
            strcpy(temp_dir, "C:\\Windows\\Temp\\");
        }

        char cmdline[2048];
        snprintf(
            cmdline,
            sizeof(cmdline),
            "\"%s\" --app=%s --window-size=1600,920 --user-data-dir=\"%s%s\" --no-first-run --no-default-browser-check --enable-gpu-rasterization --ignore-gpu-blocklist",
            browser_path,
            url,
            temp_dir,
            APP_PROFILE_DIR
        );

        STARTUPINFOA si;
        PROCESS_INFORMATION pi;
        ZeroMemory(&si, sizeof(si));
        si.cb = sizeof(si);
        ZeroMemory(&pi, sizeof(pi));

        if (CreateProcessA(browser_path, cmdline, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            return;
        }
    }

    ShellExecuteA(NULL, "open", url, NULL, NULL, SW_SHOWNORMAL);
}

static void send_all(SOCKET s, const char *buf, int len) {
    int total = 0;
    while (total < len) {
        int sent = send(s, buf + total, len - total, 0);
        if (sent <= 0) break;
        total += sent;
    }
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmd, int nShow) {
    (void)hInst; (void)hPrev; (void)lpCmd; (void)nShow;

    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        return 1;
    }

    SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (srv == INVALID_SOCKET) {
        WSACleanup();
        return 1;
    }

    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;

    if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) == SOCKET_ERROR) {
        closesocket(srv);
        WSACleanup();
        return 1;
    }

    int addr_len = sizeof(addr);
    if (getsockname(srv, (struct sockaddr *)&addr, &addr_len) == SOCKET_ERROR) {
        closesocket(srv);
        WSACleanup();
        return 1;
    }
    int port = ntohs(addr.sin_port);

    if (listen(srv, 16) == SOCKET_ERROR) {
        closesocket(srv);
        WSACleanup();
        return 1;
    }

    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/", port);
    launch_app_window(url);

    ULONGLONG start_tick = GetTickCount64();
    ULONGLONG last_ping = start_tick;
    ULONGLONG bye_tick = 0;
    int has_served_page = 0;

    for (;;) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(srv, &rfds);

        struct timeval tv;
        tv.tv_sec = 0;
        tv.tv_usec = 250000;

        int ready = select(0, &rfds, NULL, NULL, &tv);
        ULONGLONG now = GetTickCount64();

        if (ready > 0 && FD_ISSET(srv, &rfds)) {
            SOCKET cli = accept(srv, NULL, NULL);
            if (cli != INVALID_SOCKET) {
                DWORD rcv_to = 1500;
                setsockopt(cli, SOL_SOCKET, SO_RCVTIMEO, (const char *)&rcv_to, sizeof(rcv_to));

                char req[2048];
                int rlen = recv(cli, req, sizeof(req) - 1, 0);
                if (rlen > 0) {
                    req[rlen] = '\0';
                    if (strncmp(req, "GET /ping", 9) == 0 || strncmp(req, "POST /ping", 10) == 0) {
                        last_ping = now;
                        bye_tick = 0;
                        const char *resp = "HTTP/1.1 204 No Content\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                        send_all(cli, resp, (int)strlen(resp));
                    } else if (strncmp(req, "POST /bye", 9) == 0 || strncmp(req, "GET /bye", 8) == 0) {
                        bye_tick = now;
                        const char *resp = "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n";
                        send_all(cli, resp, (int)strlen(resp));
                    } else if (strncmp(req, "GET /favicon", 12) == 0) {
                        const char *resp = "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n";
                        send_all(cli, resp, (int)strlen(resp));
                    } else {
                        has_served_page = 1;
                        last_ping = now;
                        bye_tick = 0;

                        char hdr[256];
                        int hlen = snprintf(
                            hdr,
                            sizeof(hdr),
                            "HTTP/1.1 200 OK\r\n"
                            "Content-Type: text/html; charset=utf-8\r\n"
                            "Content-Length: %u\r\n"
                            "Cache-Control: no-store\r\n"
                            "Connection: close\r\n\r\n",
                            EMBEDDED_HTML_LEN
                        );
                        send_all(cli, hdr, hlen);
                        send_all(cli, (const char *)EMBEDDED_HTML, (int)EMBEDDED_HTML_LEN);
                    }
                }
                shutdown(cli, SD_SEND);
                closesocket(cli);
            }
        }

        if (bye_tick > 0 && (now - bye_tick) > 2500) {
            break;
        }
        if (has_served_page && (now - last_ping) > 16000) {
            break;
        }
        if (!has_served_page && (now - start_tick) > 45000) {
            break;
        }
    }

    closesocket(srv);
    WSACleanup();
    return 0;
}
