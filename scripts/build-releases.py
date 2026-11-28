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


def build_commit_exe(commit_sha: str, base_name: str, profile_tag: str):
    work_dir = f"/tmp/release-build-{base_name}"
    shutil.rmtree(work_dir, ignore_errors=True)
    os.makedirs(work_dir, exist_ok=True)

    archive = subprocess.Popen(["git", "archive", commit_sha], cwd=REPO_ROOT, stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", work_dir], stdin=archive.stdout, check=True)
    archive.wait()

    os.symlink(os.path.join(REPO_ROOT, "node_modules"), os.path.join(work_dir, "node_modules"))
    subprocess.run(["npm", "--prefix", work_dir, "run", "build"], check=True)

    dist_dir = os.path.join(work_dir, "dist")
    standalone_html = build_single_html(dist_dir, include_heartbeat=False)
    with open(os.path.join(OUT_DIR, f"{base_name}.html"), "wb") as f:
        f.write(standalone_html)

    exe_html = build_single_html(dist_dir, include_heartbeat=True)
    header_path = os.path.join(work_dir, "embedded_payload.h")
    with open(header_path, "w", encoding="utf-8") as hf:
        hf.write(f'#define APP_PROFILE_DIR "{profile_tag}"\n')
        hf.write(f"static const unsigned int EMBEDDED_HTML_LEN = {len(exe_html)}u;\n")
        hf.write("static const unsigned char EMBEDDED_HTML[] = {\n")
        for i in range(0, len(exe_html), 24):
            chunk = exe_html[i : i + 24]
            hf.write("  " + ",".join(str(b) for b in chunk) + ",\n")
        hf.write("  0\n};\n")

    exe_out = os.path.join(OUT_DIR, f"{base_name}.exe")
    cmd = [
        sys.executable, "-m", "ziglang", "cc",
        "-target", "x86_64-windows-gnu",
        "-O2", "-s",
        f"-I{work_dir}",
        "-Wl,--subsystem,windows",
        LAUNCHER_C,
        "-lws2_32", "-lshell32",
        "-o", exe_out,
    ]
    subprocess.run(cmd, check=True)

    with open(exe_out, "rb") as ef:
        data = ef.read(1024)
        assert data[:2] == b"MZ"
        pe_off = struct.unpack_from("<I", data, 0x3C)[0]
        assert data[pe_off : pe_off + 4] == b"PE\x00\x00"
    print(f"Built {exe_out} ({os.path.getsize(exe_out)} bytes)")


if __name__ == "__main__":
    build_commit_exe("a860bc260bd15ed4b8602ad6e89b8008320db094", "LiminalLibrary_v1_Intermediate", "LiminalLibraryApp_v1")
    build_commit_exe("da9562158a88dca957a46bc191634bc80fa67ef0", "LiminalLibrary_v2_Parkour", "LiminalLibraryApp_v2")
