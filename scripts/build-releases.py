#!/usr/bin/env python3
import glob
import os
import re
import shutil
import struct
import subprocess
import sys

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LAUNCHER_C = os.path.join(REPO_ROOT, "scripts", "launcher.c")
LAUNCHER_V3_C = os.path.join(REPO_ROOT, "scripts", "launcher_v3.c")
OUT_DIR = os.path.join(REPO_ROOT, "compiled")
os.makedirs(OUT_DIR, exist_ok=True)

HEARTBEAT_SNIPPET = """
<script>
if (location.hostname === '127.0.0.1') {
  setInterval(function() { fetch('/ping', { cache: 'no-store' }).catch(function(){}); }, 2500);
  window.addEventListener('pagehide', function() {
    if (navigator.sendBeacon) navigator.sendBeacon('/bye', '1');
  });
}
</script>
"""


def guess_mime(rel_path: str) -> str:
    low = rel_path.lower()
    if low.endswith(".html"):
        return "text/html; charset=utf-8"
    if low.endswith(".css"):
        return "text/css; charset=utf-8"
    if low.endswith(".js") or low.endswith(".mjs"):
        return "application/javascript; charset=utf-8"
    if low.endswith(".ogg"):
        return "audio/ogg"
    if low.endswith(".wav"):
        return "audio/wav"
    if low.endswith(".mp3"):
        return "audio/mpeg"
    if low.endswith(".png"):
        return "image/png"
    if low.endswith(".jpg") or low.endswith(".jpeg"):
        return "image/jpeg"
    if low.endswith(".json"):
        return "application/json; charset=utf-8"
    return "application/octet-stream"


def build_single_html(dist_dir: str, include_heartbeat: bool) -> bytes:
    html_path = os.path.join(dist_dir, "index.html")
    css_files = glob.glob(os.path.join(dist_dir, "assets", "*.css"))
    js_files = glob.glob(os.path.join(dist_dir, "assets", "*.js"))
    assert len(css_files) == 1 and len(js_files) == 1, f"Unexpected assets in {dist_dir}"

    with open(html_path, "r", encoding="utf-8") as f:
        html = f.read()
    with open(css_files[0], "r", encoding="utf-8") as f:
        css = f.read()
    with open(js_files[0], "r", encoding="utf-8") as f:
        js = f.read()

    safe_js = re.sub(r"</script", "<\\/script", js, flags=re.IGNORECASE)
    html = re.sub(r'<script\b[^>]*\bsrc=["\'][^"\']+["\'][^>]*>\s*</script>', "", html)
    html = re.sub(r'<link\b[^>]*\brel=["\']stylesheet["\'][^>]*>', "", html)

    head_parts = html.split("</head>")
    assert len(head_parts) == 2
    html = head_parts[0] + "<style>\n" + css + "\n</style>\n</head>" + head_parts[1]

    body_parts = html.split("</body>")
    assert len(body_parts) == 2
    extra = HEARTBEAT_SNIPPET if include_heartbeat else ""
    html = body_parts[0] + extra + '<script type="module">\n' + safe_js + "\n</script>\n</body>" + body_parts[1]
    return html.encode("utf-8")


def build_vfs_exe(commit_sha: str, base_name: str, profile_tag: str):
    """
    Builds a self-contained Windows x64 .exe embedding the full Vite dist/
    (HTML, JS, CSS, all 184 real audio files) + built-in 4-player Porthole /coop-ws server!
    """
    work_dir = f"/tmp/release-build-{base_name}"
    shutil.rmtree(work_dir, ignore_errors=True)
    os.makedirs(work_dir, exist_ok=True)

    archive = subprocess.Popen(["git", "archive", commit_sha], cwd=REPO_ROOT, stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", work_dir], stdin=archive.stdout, check=True)
    archive.wait()

    os.symlink(os.path.join(REPO_ROOT, "node_modules"), os.path.join(work_dir, "node_modules"))
    subprocess.run(["npm", "--prefix", work_dir, "run", "build"], check=True)

    dist_dir = os.path.join(work_dir, "dist")

    # Inject local window lifecycle heartbeat into dist/index.html
    idx_path = os.path.join(dist_dir, "index.html")
    with open(idx_path, "r", encoding="utf-8") as f:
        idx_html = f.read()
    if "/ping" not in idx_html:
        idx_html = idx_html.replace("</body>", HEARTBEAT_SNIPPET + "\n</body>")
        with open(idx_path, "w", encoding="utf-8") as f:
            f.write(idx_html)

    exe_out = os.path.join(OUT_DIR, f"{base_name}.exe")
    cmd = [
        sys.executable, "-m", "ziglang", "cc",
        "-target", "x86_64-windows-gnu",
        "-O2", "-s",
        f"-DAPP_PROFILE_DIR=\"{profile_tag}\"",
        "-Wl,--subsystem,windows",
        LAUNCHER_V3_C,
        "-lws2_32", "-lshell32",
        "-o", exe_out,
    ]
    subprocess.run(cmd, check=True)

    # Verify PE header
    with open(exe_out, "rb") as ef:
        data = ef.read(1024)
        assert data[:2] == b"MZ"
        pe_off = struct.unpack_from("<I", data, 0x3C)[0]
        assert data[pe_off : pe_off + 4] == b"PE\x00\x00"

    # Append VFS trailer: [blob][VfsEntry table][u32 count][u64 dir_off][u64 blob_off]["LMNVFS01"]
    # VfsEntry C layout: char path[160]; char mime[48]; uint32_t offset; uint32_t length; (216 bytes)
    entries = []
    blob_parts = []
    cur_offset = 0

    for root, _dirs, files in os.walk(dist_dir):
        for fname in sorted(files):
            full_p = os.path.join(root, fname)
            rel_p = "/" + os.path.relpath(full_p, dist_dir).replace("\\", "/")
            rel_bytes = rel_p.encode("utf-8")
            assert len(rel_bytes) < 160, f"VFS path too long: {rel_p}"
            mime_bytes = guess_mime(rel_p).encode("utf-8")[:47]
            with open(full_p, "rb") as rf:
                raw = rf.read()
            entries.append((rel_bytes, mime_bytes, cur_offset, len(raw)))
            blob_parts.append(raw)
            cur_offset += len(raw)

    with open(exe_out, "ab") as ef:
        blob_off = ef.tell()
        for part in blob_parts:
            ef.write(part)
        dir_off = ef.tell()
        for path_b, mime_b, off, length in entries:
            rec = struct.pack("<160s48sII", path_b, mime_b, off, length)
            assert len(rec) == 216
            ef.write(rec)
        footer = struct.pack("<IQQ8s", len(entries), dir_off, blob_off, b"LMNVFS01")
        assert len(footer) == 28
        ef.write(footer)

    print(f"Built VFS .exe: {exe_out} ({os.path.getsize(exe_out) / (1024*1024):.2f} MB, {len(entries)} embedded files)")


if __name__ == "__main__":
    target_ver = sys.argv[1] if len(sys.argv) > 1 else "v0.9.0"
    target_sha = sys.argv[2] if len(sys.argv) > 2 else "HEAD"
    safe_tag = re.sub(r"[^a-zA-Z0-9_.-]", "_", target_ver)
    build_vfs_exe(target_sha, f"LiminalLibrary_{safe_tag}", f"LiminalLibraryApp_{safe_tag}")
