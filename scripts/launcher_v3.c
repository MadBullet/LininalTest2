#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef APP_PROFILE_DIR
#define APP_PROFILE_DIR "LiminalLibraryApp_v9"
#endif

/* ==========================================================================
   Minimal Pure-C SHA-1 + Base64 for RFC-6455 WebSocket Handshake
   ========================================================================== */
static uint32_t rol32(uint32_t v, int bits) {
    return (v << bits) | (v >> (32 - bits));
}

static void sha1_compute(const uint8_t *msg, size_t len, uint8_t out[20]) {
    uint32_t h0 = 0x67452301u, h1 = 0xEFCDAB89u, h2 = 0x98BADCFEu, h3 = 0x10325476u, h4 = 0xC3D2E1F0u;
    size_t new_len = len + 1;
    while ((new_len % 64) != 56) new_len++;
    uint8_t *buf = (uint8_t *)calloc(new_len + 8, 1);
    if (!buf) return;
    memcpy(buf, msg, len);
    buf[len] = 0x80;
    uint64_t bit_len = (uint64_t)len * 8u;
    for (int i = 0; i < 8; i++) {
        buf[new_len + i] = (uint8_t)((bit_len >> (56 - i * 8)) & 0xFFu);
    }

    for (size_t off = 0; off < new_len + 8; off += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; i++) {
            w[i] = ((uint32_t)buf[off + i * 4] << 24) |
                   ((uint32_t)buf[off + i * 4 + 1] << 16) |
                   ((uint32_t)buf[off + i * 4 + 2] << 8) |
                   ((uint32_t)buf[off + i * 4 + 3]);
        }
        for (int i = 16; i < 80; i++) {
            w[i] = rol32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        }
        uint32_t a = h0, b = h1, c = h2, d = h3, e = h4;
        for (int i = 0; i < 80; i++) {
            uint32_t f, k;
            if (i < 20) { f = (b & c) | ((~b) & d); k = 0x5A827999u; }
            else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1u; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDCu; }
            else { f = b ^ c ^ d; k = 0xCA62C1D6u; }
            uint32_t temp = rol32(a, 5) + f + e + k + w[i];
            e = d; d = c; c = rol32(b, 30); b = a; a = temp;
        }
        h0 += a; h1 += b; h2 += c; h3 += d; h4 += e;
    }
    free(buf);
    uint32_t hs[5] = { h0, h1, h2, h3, h4 };
    for (int i = 0; i < 5; i++) {
        out[i * 4 + 0] = (uint8_t)(hs[i] >> 24);
        out[i * 4 + 1] = (uint8_t)(hs[i] >> 16);
        out[i * 4 + 2] = (uint8_t)(hs[i] >> 8);
        out[i * 4 + 3] = (uint8_t)(hs[i]);
    }
}

static void base64_encode_20(const uint8_t in[20], char out[29]) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    int j = 0;
    for (int i = 0; i < 18; i += 3) {
        uint32_t v = ((uint32_t)in[i] << 16) | ((uint32_t)in[i + 1] << 8) | in[i + 2];
        out[j++] = tbl[(v >> 18) & 63];
        out[j++] = tbl[(v >> 12) & 63];
        out[j++] = tbl[(v >> 6) & 63];
        out[j++] = tbl[v & 63];
    }
    uint32_t tail = ((uint32_t)in[18] << 16) | ((uint32_t)in[19] << 8);
    out[j++] = tbl[(tail >> 18) & 63];
    out[j++] = tbl[(tail >> 12) & 63];
    out[j++] = tbl[(tail >> 6) & 63];
    out[j++] = '=';
    out[j] = '\0';
}

/* ==========================================================================
   Embedded VFS Reader (PE Trailer: [blob][entries][u32 count][u64 dir_off][u64 blob_off]["LMNVFS01"])
   ========================================================================== */
typedef struct {
    char path[160];
    char mime[48];
    uint32_t offset;
    uint32_t length;
} VfsEntry;

_Static_assert(sizeof(VfsEntry) == 216, "VfsEntry must match Python struct layout (216 bytes)");

static uint8_t *g_vfs_blob = NULL;
static VfsEntry *g_vfs_entries = NULL;
static uint32_t g_vfs_count = 0;

static int load_self_vfs(void) {
    wchar_t exe_path[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, exe_path, MAX_PATH * 2);
    if (n == 0 || n >= MAX_PATH * 2) return 0;

    FILE *fp = _wfopen(exe_path, L"rb");
    if (!fp) return 0;

    if (_fseeki64(fp, -28, SEEK_END) != 0) { fclose(fp); return 0; }
    uint8_t footer[28];
    if (fread(footer, 1, 28, fp) != 28) { fclose(fp); return 0; }
    if (memcmp(footer + 20, "LMNVFS01", 8) != 0) { fclose(fp); return 0; }

    uint32_t count = 0;
    uint64_t dir_off = 0, blob_off = 0;
    memcpy(&count, footer + 0, 4);
    memcpy(&dir_off, footer + 4, 8);
    memcpy(&blob_off, footer + 12, 8);

    if (count == 0 || count > 4096 || dir_off < blob_off) { fclose(fp); return 0; }

    uint64_t blob_len = dir_off - blob_off;
    g_vfs_blob = (uint8_t *)malloc((size_t)blob_len);
    g_vfs_entries = (VfsEntry *)calloc(count, sizeof(VfsEntry));
    if (!g_vfs_blob || !g_vfs_entries) { fclose(fp); return 0; }

    if (_fseeki64(fp, (long long)blob_off, SEEK_SET) != 0) { fclose(fp); return 0; }
    if (blob_len > 0 && fread(g_vfs_blob, 1, (size_t)blob_len, fp) != (size_t)blob_len) {
        fclose(fp);
        return 0;
    }
    if (_fseeki64(fp, (long long)dir_off, SEEK_SET) != 0) { fclose(fp); return 0; }
    if (fread(g_vfs_entries, sizeof(VfsEntry), count, fp) != count) {
        fclose(fp);
        return 0;
    }
    fclose(fp);
    g_vfs_count = count;
    return 1;
}

static const VfsEntry *find_vfs_entry(const char *url_path) {
    char clean[160];
    int i = 0;
    while (url_path[i] && url_path[i] != '?' && url_path[i] != '#' && i < 158) {
        clean[i] = url_path[i];
        i++;
    }
    clean[i] = '\0';
    if (strcmp(clean, "/") == 0 || clean[0] == '\0') {
        strcpy(clean, "/index.html");
    }
    for (uint32_t k = 0; k < g_vfs_count; k++) {
        if (strcmp(g_vfs_entries[k].path, clean) == 0) {
            return &g_vfs_entries[k];
        }
    }
    return NULL;
}

/* Native WebView2 window is created on a dedicated UI thread. */
extern HANDLE start_game_window(const char *url);

static void send_all(SOCKET s, const void *buf, int len) {
    const char *p = (const char *)buf;
    int total = 0;
    while (total < len) {
        int sent = send(s, p + total, len - total, 0);
        if (sent <= 0) break;
        total += sent;
    }
}

/* ==========================================================================
   Built-in 4-Player Co-op WebSocket Relay (/coop-ws) for Standalone .exe!
   ========================================================================== */
#define MAX_WS_CLIENTS 16
#define MAX_ROOMS 8
#define MAX_ROOM_PLAYERS 4

typedef struct {
    int active;
    SOCKET sock;
    char id[16];
    char room_code[8];
    int slot_index;
    char name[64];
    char model_id[24];
    double x, y, z, vx, vy, vz, yaw, pitch;
    char anim[24];
    int wall_right;
    int flashlight;
    int speaking;
    int playing;
    int eye_trial;
    uint8_t rx_buf[32768];
    int rx_len;
} WsClient;

typedef struct {
    int active;
    char code[8];
    char host_id[16];
    int world_seed;
    int cycle_count;
    int is_abyss;
} CoopRoom;

static WsClient g_clients[MAX_WS_CLIENTS];
static CoopRoom g_rooms[MAX_ROOMS];
static char g_latest_room[8] = "";
static unsigned int g_id_seq = 1;

static void ws_send_frame(SOCKET s, uint8_t opcode, const void *payload, size_t len) {
    uint8_t hdr[10];
    int hlen = 0;
    hdr[0] = (uint8_t)(0x80u | (opcode & 0x0Fu));
    if (len < 126) {
        hdr[1] = (uint8_t)len;
        hlen = 2;
    } else if (len < 65536) {
        hdr[1] = 126;
        hdr[2] = (uint8_t)((len >> 8) & 0xFFu);
        hdr[3] = (uint8_t)(len & 0xFFu);
        hlen = 4;
    } else {
        return;
    }
    send_all(s, hdr, hlen);
    if (len > 0) send_all(s, payload, (int)len);
}

static void ws_send_text(SOCKET s, const char *txt) {
    ws_send_frame(s, 0x01, txt, strlen(txt));
}

/* Minimal JSON field extractors for trusted game protocol */
static int json_get_str(const char *json, const char *key, char *out, size_t max_len) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    p++;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
    if (*p != '"') return 0;
    p++;
    size_t j = 0;
    while (*p && *p != '"' && j + 1 < max_len) {
        if (*p == '\\' && *(p + 1)) p++;
        out[j++] = *p++;
    }
    out[j] = '\0';
    return 1;
}

static double json_get_num(const char *json, const char *key, double def_val) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return def_val;
    p = strchr(p + strlen(pat), ':');
    if (!p) return def_val;
    p++;
    while (*p == ' ' || *p == '\t') p++;
    return strtod(p, NULL);
}

static int json_get_bool(const char *json, const char *key, int def_val) {
    char pat[64];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char *p = strstr(json, pat);
    if (!p) return def_val;
    p = strchr(p + strlen(pat), ':');
    if (!p) return def_val;
    p++;
    while (*p == ' ' || *p == '\t') p++;
    if (strncmp(p, "true", 4) == 0) return 1;
    if (strncmp(p, "false", 5) == 0) return 0;
    return def_val;
}

static CoopRoom *find_room(const char *code) {
    if (!code || !code[0]) return NULL;
    for (int i = 0; i < MAX_ROOMS; i++) {
        if (g_rooms[i].active && strcmp(g_rooms[i].code, code) == 0) return &g_rooms[i];
    }
    return NULL;
}

static int count_room_players(const char *code) {
    int c = 0;
    for (int i = 0; i < MAX_WS_CLIENTS; i++) {
        if (g_clients[i].active && strcmp(g_clients[i].room_code, code) == 0) c++;
    }
    return c;
}

static void broadcast_room_text(const char *code, const char *txt, const char *exclude_id) {
    for (int i = 0; i < MAX_WS_CLIENTS; i++) {
        if (!g_clients[i].active) continue;
        if (strcmp(g_clients[i].room_code, code) != 0) continue;
        if (exclude_id && strcmp(g_clients[i].id, exclude_id) == 0) continue;
        ws_send_text(g_clients[i].sock, txt);
    }
}

static void remove_client_from_room(WsClient *c) {
    if (!c->room_code[0]) return;
    char code[8];
    strcpy(code, c->room_code);
    c->room_code[0] = '\0';

    CoopRoom *r = find_room(code);
    if (!r) return;

    if (count_room_players(code) == 0) {
        r->active = 0;
        if (strcmp(g_latest_room, code) == 0) g_latest_room[0] = '\0';
        return;
    }

    if (strcmp(r->host_id, c->id) == 0) {
        for (int i = 0; i < MAX_WS_CLIENTS; i++) {
            if (g_clients[i].active && strcmp(g_clients[i].room_code, code) == 0) {
                strcpy(r->host_id, g_clients[i].id);
                break;
            }
        }
    }

    char msg[256];
    snprintf(msg, sizeof(msg), "{\"type\":\"peer_left\",\"playerId\":\"%s\",\"hostId\":\"%s\"}", c->id, r->host_id);
    broadcast_room_text(code, msg, NULL);
}

static void disconnect_ws_client(WsClient *c) {
    if (!c->active) return;
    remove_client_from_room(c);
    closesocket(c->sock);
    c->active = 0;
}

static void format_peer_json(const WsClient *p, char *buf, size_t sz) {
    snprintf(
        buf, sz,
        "{\"id\":\"%s\",\"slotIndex\":%d,\"name\":\"%s\",\"modelId\":\"%s\","
        "\"x\":%.3f,\"y\":%.3f,\"z\":%.3f,\"vx\":%.2f,\"vy\":%.2f,\"vz\":%.2f,"
        "\"yaw\":%.3f,\"pitch\":%.3f,\"anim\":\"%s\",\"wallRight\":%s,\"flashlight\":%s,\"speaking\":%s,\"playing\":%s,\"eyeTrial\":%s}",
        p->id, p->slot_index, p->name, p->model_id,
        p->x, p->y, p->z, p->vx, p->vy, p->vz,
        p->yaw, p->pitch, p->anim,
        p->wall_right ? "true" : "false",
        p->flashlight ? "true" : "false",
        p->speaking ? "true" : "false",
        p->playing ? "true" : "false",
        p->eye_trial ? "true" : "false"
    );
}

static void handle_ws_message(WsClient *c, uint8_t opcode, const uint8_t *data, size_t len) {
    if (opcode == 0x08) { /* Close */
        disconnect_ws_client(c);
        return;
    }
    if (opcode == 0x09) { /* Ping -> Pong */
        ws_send_frame(c->sock, 0x0A, data, len);
        return;
    }
    if (opcode == 0x02) { /* Binary voice packet relay */
        if (!c->room_code[0] || len < 4 || len > 24576) return;
        uint8_t out[24600];
        out[0] = 0x56;
        out[1] = (uint8_t)(c->slot_index & 0xFF);
        memset(out + 2, 0, 14);
        strncpy((char *)(out + 2), c->id, 14);
        memcpy(out + 16, data, len);
        for (int i = 0; i < MAX_WS_CLIENTS; i++) {
            if (!g_clients[i].active || &g_clients[i] == c) continue;
            if (strcmp(g_clients[i].room_code, c->room_code) != 0) continue;
            ws_send_frame(g_clients[i].sock, 0x02, out, 16 + len);
        }
        return;
    }
    if (opcode != 0x01 || len >= 16384) return;

    char json[16385];
    memcpy(json, data, len);
    json[len] = '\0';

    char type[32] = "";
    if (!json_get_str(json, "type", type, sizeof(type))) return;

    if (strcmp(type, "create_room") == 0) {
        remove_client_from_room(c);
        json_get_str(json, "name", c->name, sizeof(c->name));
        json_get_str(json, "modelId", c->model_id, sizeof(c->model_id));
        c->slot_index = 0;

        CoopRoom *slot = NULL;
        for (int i = 0; i < MAX_ROOMS; i++) {
            if (!g_rooms[i].active) { slot = &g_rooms[i]; break; }
        }
        if (!slot) slot = &g_rooms[0];

        static const char alpha[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        srand((unsigned int)(GetTickCount64() ^ (uintptr_t)c));
        for (int k = 0; k < 4; k++) slot->code[k] = alpha[rand() % 32];
        slot->code[4] = '\0';
        slot->active = 1;
        strcpy(slot->host_id, c->id);
        slot->world_seed = (int)json_get_num(json, "worldSeed", 1337);
        slot->cycle_count = (int)json_get_num(json, "cycleCount", 1);
        slot->is_abyss = json_get_bool(json, "isAbyss", 0);

        strcpy(c->room_code, slot->code);
        strcpy(g_latest_room, slot->code);

        char resp[512];
        snprintf(
            resp, sizeof(resp),
            "{\"type\":\"room_joined\",\"roomCode\":\"%s\",\"playerId\":\"%s\",\"hostId\":\"%s\","
            "\"slotIndex\":0,\"worldSeed\":%d,\"cycleCount\":%d,\"isAbyss\":%s,\"peers\":[]}",
            slot->code, c->id, slot->host_id, slot->world_seed, slot->cycle_count,
            slot->is_abyss ? "true" : "false"
        );
        ws_send_text(c->sock, resp);
    } else if (strcmp(type, "join_room") == 0) {
        char req_code[16] = "";
        json_get_str(json, "roomCode", req_code, sizeof(req_code));
        for (int i = 0; req_code[i]; i++) {
            if (req_code[i] >= 'a' && req_code[i] <= 'z') req_code[i] -= 32;
        }
        const char *target = req_code[0] ? req_code : g_latest_room;
        CoopRoom *r = find_room(target);
        if (!r) {
            ws_send_text(c->sock, "{\"type\":\"coop_error\",\"message\":\"Комната не найдена на этом сервере.\"}");
            return;
        }
        if (count_room_players(r->code) >= MAX_ROOM_PLAYERS) {
            ws_send_text(c->sock, "{\"type\":\"coop_error\",\"message\":\"Комната заполнена (максимум 4 человека).\"}");
            return;
        }
        remove_client_from_room(c);
        json_get_str(json, "name", c->name, sizeof(c->name));
        json_get_str(json, "modelId", c->model_id, sizeof(c->model_id));

        int used[4] = {0, 0, 0, 0};
        for (int i = 0; i < MAX_WS_CLIENTS; i++) {
            if (g_clients[i].active && strcmp(g_clients[i].room_code, r->code) == 0) {
                int s = g_clients[i].slot_index;
                if (s >= 0 && s < 4) used[s] = 1;
            }
        }
        c->slot_index = 0;
        for (int s = 0; s < 4; s++) { if (!used[s]) { c->slot_index = s; break; } }

        char peers_arr[4096] = "";
        int first = 1;
        for (int i = 0; i < MAX_WS_CLIENTS; i++) {
            if (g_clients[i].active && strcmp(g_clients[i].room_code, r->code) == 0) {
                char pj[768];
                format_peer_json(&g_clients[i], pj, sizeof(pj));
                if (!first) strcat(peers_arr, ",");
                strcat(peers_arr, pj);
                first = 0;
            }
        }
        strcpy(c->room_code, r->code);

        char resp[4608];
        snprintf(
            resp, sizeof(resp),
            "{\"type\":\"room_joined\",\"roomCode\":\"%s\",\"playerId\":\"%s\",\"hostId\":\"%s\","
            "\"slotIndex\":%d,\"worldSeed\":%d,\"cycleCount\":%d,\"isAbyss\":%s,\"peers\":[%s]}",
            r->code, c->id, r->host_id, c->slot_index, r->world_seed, r->cycle_count,
            r->is_abyss ? "true" : "false", peers_arr
        );
        ws_send_text(c->sock, resp);

        char self_json[768], bcast[1024];
        format_peer_json(c, self_json, sizeof(self_json));
        snprintf(bcast, sizeof(bcast), "{\"type\":\"peer_joined\",\"peer\":%s,\"hostId\":\"%s\"}", self_json, r->host_id);
        broadcast_room_text(r->code, bcast, c->id);
    } else if (strcmp(type, "leave_room") == 0) {
        remove_client_from_room(c);
        ws_send_text(c->sock, "{\"type\":\"room_left\"}");
    } else if (strcmp(type, "update_profile") == 0) {
        json_get_str(json, "name", c->name, sizeof(c->name));
        json_get_str(json, "modelId", c->model_id, sizeof(c->model_id));
        if (c->room_code[0]) {
            char msg[256];
            snprintf(msg, sizeof(msg), "{\"type\":\"peer_profile\",\"playerId\":\"%s\",\"name\":\"%s\",\"modelId\":\"%s\"}", c->id, c->name, c->model_id);
            broadcast_room_text(c->room_code, msg, c->id);
        }
    } else if (strcmp(type, "state") == 0) {
        if (!c->room_code[0]) return;
        c->x = json_get_num(json, "x", 0);
        c->y = json_get_num(json, "y", 0);
        c->z = json_get_num(json, "z", 0);
        c->vx = json_get_num(json, "vx", 0);
        c->vy = json_get_num(json, "vy", 0);
        c->vz = json_get_num(json, "vz", 0);
        c->yaw = json_get_num(json, "yaw", 0);
        c->pitch = json_get_num(json, "pitch", 0);
        json_get_str(json, "anim", c->anim, sizeof(c->anim));
        c->wall_right = json_get_bool(json, "wallRight", 0);
        c->flashlight = json_get_bool(json, "flashlight", 1);
        c->speaking = json_get_bool(json, "speaking", 0);
        c->playing = json_get_bool(json, "playing", 0);
        c->eye_trial = json_get_bool(json, "eyeTrial", 0);

        char msg[512];
        snprintf(
            msg, sizeof(msg),
            "{\"type\":\"peer_state\",\"id\":\"%s\",\"x\":%.3f,\"y\":%.3f,\"z\":%.3f,"
            "\"vx\":%.2f,\"vy\":%.2f,\"vz\":%.2f,\"yaw\":%.3f,\"pitch\":%.3f,"
            "\"anim\":\"%s\",\"wallRight\":%s,\"flashlight\":%s,\"speaking\":%s,\"playing\":%s,\"eyeTrial\":%s}",
            c->id, c->x, c->y, c->z, c->vx, c->vy, c->vz, c->yaw, c->pitch, c->anim,
            c->wall_right ? "true" : "false",
            c->flashlight ? "true" : "false",
            c->speaking ? "true" : "false",
            c->playing ? "true" : "false",
            c->eye_trial ? "true" : "false"
        );
        broadcast_room_text(c->room_code, msg, c->id);
    } else if (strcmp(type, "sfx") == 0) {
        if (!c->room_code[0]) return;
        char kind[32] = "step_walk", surf[24] = "wood";
        json_get_str(json, "kind", kind, sizeof(kind));
        json_get_str(json, "surface", surf, sizeof(surf));
        double sx = json_get_num(json, "x", c->x);
        double sy = json_get_num(json, "y", c->y);
        double sz = json_get_num(json, "z", c->z);
        char msg[256];
        snprintf(msg, sizeof(msg), "{\"type\":\"peer_sfx\",\"id\":\"%s\",\"kind\":\"%s\",\"surface\":\"%s\",\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}",
                 c->id, kind, surf, sx, sy, sz);
        broadcast_room_text(c->room_code, msg, c->id);
    } else if (strcmp(type, "world_event") == 0 || strcmp(type, "world_request") == 0) {
        CoopRoom *r = find_room(c->room_code);
        if (!r || len > 8192) return;
        const int is_event = strcmp(type, "world_event") == 0;
        if (is_event && strcmp(r->host_id, c->id) != 0) return;
        /* Wrap untrusted payload rather than letting it override the envelope. */
        size_t end = strlen(json);
        while (end && (json[end - 1] == ' ' || json[end - 1] == '\n' || json[end - 1] == '\r' || json[end - 1] == '\t')) end--;
        if (end < 2 || json[end - 1] != '}') return;
        char msg[8300];
        int written = snprintf(msg, sizeof(msg), "{\"type\":\"%s\",\"playerId\":\"%s\",\"payload\":%.*s}", type, c->id, (int)end, json);
        if (written < 0 || written >= (int)sizeof(msg)) return;
        if (is_event) {
            broadcast_room_text(r->code, msg, c->id);
        } else {
            for (int i = 0; i < MAX_WS_CLIENTS; i++) {
                WsClient *target = &g_clients[i];
                if (target->active && target != c && strcmp(target->room_code, r->code) == 0 && strcmp(target->id, r->host_id) == 0) {
                    ws_send_text(target->sock, msg);
                    break;
                }
            }
        }
    } else if (strcmp(type, "world_sync") == 0) {
        CoopRoom *r = find_room(c->room_code);
        if (!r || strcmp(r->host_id, c->id) != 0) return;
        r->world_seed = (int)json_get_num(json, "worldSeed", r->world_seed);
        r->cycle_count = (int)json_get_num(json, "cycleCount", r->cycle_count);
        r->is_abyss = json_get_bool(json, "isAbyss", r->is_abyss);
        int reset_pos = json_get_bool(json, "resetPositions", 1);
        char msg[256];
        snprintf(msg, sizeof(msg), "{\"type\":\"world_sync\",\"worldSeed\":%d,\"cycleCount\":%d,\"isAbyss\":%s,\"resetPositions\":%s}",
                 r->world_seed, r->cycle_count, r->is_abyss ? "true" : "false", reset_pos ? "true" : "false");
        broadcast_room_text(r->code, msg, c->id);
    }
}

static void pump_ws_client(WsClient *c) {
    int n = recv(c->sock, (char *)(c->rx_buf + c->rx_len), sizeof(c->rx_buf) - c->rx_len, 0);
    if (n <= 0) {
        int err = WSAGetLastError();
        if (n == 0 || (err != WSAEWOULDBLOCK && err != WSAEINTR)) {
            disconnect_ws_client(c);
        }
        return;
    }
    c->rx_len += n;

    while (c->rx_len >= 2) {
        const uint8_t *b = c->rx_buf;
        uint8_t opcode = b[0] & 0x0Fu;
        int masked = (b[1] & 0x80u) != 0;
        uint64_t plen = b[1] & 0x7Fu;
        int hlen = 2;
        if (plen == 126) {
            if (c->rx_len < 4) return;
            plen = ((uint64_t)b[2] << 8) | b[3];
            hlen = 4;
        } else if (plen == 127) {
            disconnect_ws_client(c);
            return;
        }
        if (masked) hlen += 4;
        if (plen > 28000) {
            disconnect_ws_client(c);
            return;
        }
        if ((uint64_t)c->rx_len < (uint64_t)hlen + plen) return;

        uint8_t payload[28000];
        if (masked) {
            const uint8_t *mask = b + hlen - 4;
            const uint8_t *enc = b + hlen;
            for (uint64_t i = 0; i < plen; i++) {
                payload[i] = enc[i] ^ mask[i & 3];
            }
        } else {
            memcpy(payload, b + hlen, (size_t)plen);
        }

        int frame_total = hlen + (int)plen;
        memmove(c->rx_buf, c->rx_buf + frame_total, c->rx_len - frame_total);
        c->rx_len -= frame_total;

        handle_ws_message(c, opcode, payload, (size_t)plen);
        if (!c->active) return;
    }
}

static int try_upgrade_websocket(SOCKET cli, const char *req) {
    if (strncmp(req, "GET /coop-ws", 12) != 0) return 0;
    const char *k = strstr(req, "Sec-WebSocket-Key:");
    if (!k) k = strstr(req, "sec-websocket-key:");
    if (!k) return 0;
    k += 18;
    while (*k == ' ' || *k == '\t') k++;
    char key[128];
    int i = 0;
    while (*k && *k != '\r' && *k != '\n' && i < 64) key[i++] = *k++;
    key[i] = '\0';

    char concat[160];
    snprintf(concat, sizeof(concat), "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key);
    uint8_t digest[20];
    sha1_compute((const uint8_t *)concat, strlen(concat), digest);
    char accept_b64[29];
    base64_encode_20(digest, accept_b64);

    WsClient *slot = NULL;
    for (int s = 0; s < MAX_WS_CLIENTS; s++) {
        if (!g_clients[s].active) { slot = &g_clients[s]; break; }
    }
    if (!slot) return 0;

    char resp[512];
    int rlen = snprintf(
        resp, sizeof(resp),
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        "Sec-WebSocket-Accept: %s\r\n\r\n",
        accept_b64
    );
    send_all(cli, resp, rlen);

    u_long nonblock = 1;
    ioctlsocket(cli, FIONBIO, &nonblock);

    ZeroMemory(slot, sizeof(*slot));
    slot->active = 1;
    slot->sock = cli;
    snprintf(slot->id, sizeof(slot->id), "p_%u", g_id_seq++);
    strcpy(slot->name, "Странник");
    strcpy(slot->model_id, "archivist");
    strcpy(slot->anim, "idle");
    slot->z = 2.35;
    slot->flashlight = 1;

    char welcome[256];
    if (g_latest_room[0]) {
        snprintf(welcome, sizeof(welcome), "{\"type\":\"welcome\",\"playerId\":\"%s\",\"defaultRoomCode\":\"%s\"}", slot->id, g_latest_room);
    } else {
        snprintf(welcome, sizeof(welcome), "{\"type\":\"welcome\",\"playerId\":\"%s\",\"defaultRoomCode\":null}", slot->id);
    }
    ws_send_text(cli, welcome);
    return 1;
}

/* LAN is not exposed until the local player explicitly creates a room. */
static SOCKET open_coop_listener(void) {
    SOCKET listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listener == INVALID_SOCKET) return INVALID_SOCKET;
    BOOL exclusive = TRUE;
    setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&exclusive, sizeof(exclusive));
    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(5173);
    if (bind(listener, (struct sockaddr *)&addr, sizeof(addr)) == SOCKET_ERROR ||
        listen(listener, 32) == SOCKET_ERROR) {
        closesocket(listener);
        return INVALID_SOCKET;
    }
    return listener;
}

static int has_request_header(const char *request, const char *name, const char *value) {
    size_t name_len = strlen(name);
    const char *line = strstr(request, "\r\n");
    while (line && line[2]) {
        line += 2;
        const char *end = strstr(line, "\r\n");
        if (!end || end == line) break;
        if ((size_t)(end - line) > name_len && line[name_len] == ':' &&
            _strnicmp(line, name, name_len) == 0) {
            const char *v = line + name_len + 1;
            while (v < end && (*v == ' ' || *v == '\t')) v++;
            size_t value_len = strlen(value);
            return (size_t)(end - v) == value_len && memcmp(v, value, value_len) == 0;
        }
        line = end;
    }
    return 0;
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmd, int nShow) {
    (void)hInst; (void)hPrev; (void)lpCmd; (void)nShow;

    if (!load_self_vfs()) {
        MessageBoxW(NULL, L"Не удалось загрузить встроенный архив ресурсов (.exe).", L"Библиотека Снов", MB_ICONERROR);
        return 1;
    }

    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 1;

    SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (srv == INVALID_SOCKET) { WSACleanup(); return 1; }

    /* A stable loopback origin keeps localStorage (journal/settings) across
       restarts. No LAN listener exists before the player hosts a room. */
    BOOL local_exclusive = TRUE;
    setsockopt(srv, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&local_exclusive, sizeof(local_exclusive));
    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(5174);
    if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) == SOCKET_ERROR) {
        MessageBoxW(NULL, L"Локальный порт 5174 занят. Закройте другую копию игры или приложение, использующее этот порт.", L"Библиотека Снов", MB_ICONERROR);
        closesocket(srv);
        WSACleanup();
        return 1;
    }
    SOCKET coop_srv = INVALID_SOCKET;
    ULONGLONG coop_started = 0;
    int coop_had_room = 0;
    int addr_len = sizeof(addr);
    getsockname(srv, (struct sockaddr *)&addr, &addr_len);
    int port = ntohs(addr.sin_port);

    if (listen(srv, 32) == SOCKET_ERROR) {
        closesocket(srv);
        WSACleanup();
        return 1;
    }

    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/", port);
    HANDLE window_thread = start_game_window(url);
    if (!window_thread) {
        MessageBoxW(NULL, L"Не удалось создать поток игрового окна.", L"Библиотека Снов", MB_ICONERROR);
        closesocket(srv);
        WSACleanup();
        return 1;
    }

    for (;;) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(srv, &rfds);
        if (coop_srv != INVALID_SOCKET) FD_SET(coop_srv, &rfds);
        for (int i = 0; i < MAX_WS_CLIENTS; i++) {
            if (g_clients[i].active) FD_SET(g_clients[i].sock, &rfds);
        }

        struct timeval tv;
        tv.tv_sec = 0;
        tv.tv_usec = 30000; /* 30ms tick for low-latency Co-op & Voice */

        int ready = select(0, &rfds, NULL, NULL, &tv);
        ULONGLONG now = GetTickCount64();

        if (ready > 0) {
            for (int i = 0; i < MAX_WS_CLIENTS; i++) {
                if (g_clients[i].active && FD_ISSET(g_clients[i].sock, &rfds)) {
                    pump_ws_client(&g_clients[i]);
                }
            }

            SOCKET listeners[2] = { srv, coop_srv };
            for (int li = 0; li < 2; li++) {
                SOCKET listener = listeners[li];
                if (listener == INVALID_SOCKET || !FD_ISSET(listener, &rfds)) continue;
                struct sockaddr_in caddr;
                int clen = sizeof(caddr);
                SOCKET cli = accept(listener, (struct sockaddr *)&caddr, &clen);
                if (cli != INVALID_SOCKET) {
                    int is_loopback = (ntohl(caddr.sin_addr.s_addr) == INADDR_LOOPBACK);
                    DWORD rcv_to = 1500;
                    setsockopt(cli, SOL_SOCKET, SO_RCVTIMEO, (const char *)&rcv_to, sizeof(rcv_to));

                    char req[4096];
                    int rlen = 0;
                    while (rlen < (int)sizeof(req) - 1) {
                        int n = recv(cli, req + rlen, (int)sizeof(req) - 1 - rlen, 0);
                        if (n <= 0) break;
                        rlen += n;
                        req[rlen] = '\0';
                        if (strstr(req, "\r\n\r\n")) break;
                    }
                    if (rlen > 0 && strstr(req, "\r\n\r\n")) {
                        char expected_origin[128];
                        snprintf(expected_origin, sizeof(expected_origin), "http://127.0.0.1:%d", port);
                        if (strncmp(req, "POST /__liminal/host/start ", 27) == 0) {
                            int authorized = listener == srv && is_loopback &&
                                has_request_header(req, "X-Liminal-Local", "1") &&
                                has_request_header(req, "Origin", expected_origin);
                            const char *response;
                            if (!authorized) {
                                response = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            } else {
                                if (coop_srv == INVALID_SOCKET) {
                                    coop_srv = open_coop_listener();
                                    coop_started = now;
                                    coop_had_room = 0;
                                }
                                if (coop_srv == INVALID_SOCKET) {
                                    response = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                                } else {
                                    static const char body[] = "{\"launcher\":\"liminal\",\"port\":5173}";
                                    char header[256];
                                    int n = snprintf(header, sizeof(header), "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %u\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", (unsigned)(sizeof(body) - 1));
                                    send_all(cli, header, n);
                                    send_all(cli, body, (int)sizeof(body) - 1);
                                    response = NULL;
                                }
                            }
                            if (response) send_all(cli, response, (int)strlen(response));
                        } else if (listener == coop_srv && try_upgrade_websocket(cli, req)) {
                            cli = INVALID_SOCKET; /* Kept open in g_clients */
                        } else {
                            char method[16] = "", url_path[256] = "/";
                            sscanf(req, "%15s %255s", method, url_path);
                            const VfsEntry *ent = find_vfs_entry(url_path);
                            if (ent) {
                                char hdr[320];
                                int hlen = snprintf(
                                    hdr, sizeof(hdr),
                                    "HTTP/1.1 200 OK\r\n"
                                    "Content-Type: %s\r\n"
                                    "Content-Length: %u\r\n"
                                    "Accept-Ranges: bytes\r\n"
                                    "Cache-Control: public, max-age=3600\r\n"
                                    "Connection: close\r\n\r\n",
                                    ent->mime, ent->length
                                );
                                send_all(cli, hdr, hlen);
                                send_all(cli, g_vfs_blob + ent->offset, (int)ent->length);
                            } else {
                                const char *nf = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                                send_all(cli, nf, (int)strlen(nf));
                            }
                        }
                    }
                    if (cli != INVALID_SOCKET) {
                        shutdown(cli, SD_SEND);
                        closesocket(cli);
                    }
                }
            }
        }

        if (coop_srv != INVALID_SOCKET) {
            int any_room = 0;
            for (int i = 0; i < MAX_ROOMS; i++) if (g_rooms[i].active) any_room = 1;
            if (any_room) coop_had_room = 1;
            else if (coop_had_room || now - coop_started > 15000) {
                closesocket(coop_srv);
                coop_srv = INVALID_SOCKET;
                coop_had_room = 0;
            }
        }
        if (WaitForSingleObject(window_thread, 0) == WAIT_OBJECT_0) break;
    }

    for (int i = 0; i < MAX_WS_CLIENTS; i++) disconnect_ws_client(&g_clients[i]);
    CloseHandle(window_thread);
    if (coop_srv != INVALID_SOCKET) closesocket(coop_srv);
    closesocket(srv);
    WSACleanup();
    return 0;
}
