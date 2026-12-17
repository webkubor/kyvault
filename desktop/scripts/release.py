"""Publish both desktop targets together from a verified main working tree on Apple Silicon."""
import argparse
import hashlib
import io
import json
import os
import platform
import re
import shutil
import subprocess as sp
import tempfile
import tomllib
import zipfile
from pathlib import Path

REPO = "webkubor/kyvault"
DESKTOP = Path("desktop")
CONFIG = DESKTOP / "src-tauri/tauri.conf.json"
MANIFEST = Path("updater/latest.json")
MAC = "Ky.app.tar.gz"
DOCS = [Path(name) for name in ("README.md", "README.en.md", "docs/index.html")]


def check(ok, message):
    if not ok:
        raise SystemExit(message)


def output(*cmd):
    return sp.check_output(cmd, text=True).strip()


def run(*cmd, **kwargs):
    sp.run(cmd, check=True, **kwargs)


def api(path):
    return json.loads(output("gh", "api", f"repos/{REPO}/{path}"))


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def bridge(action, target, *args):
    run(os.environ["VERIFIED_TRIGGER"], action, str(Path.cwd()), target, *args)


def windows(head, dest):
    runs = api(f"actions/workflows/desktop.yml/runs?event=push&branch=main&head_sha={head}")
    job = next(iter(runs["workflow_runs"]), None)
    check(job and job["head_sha"] == head and job["head_repository"]["full_name"] == REPO
          and job["path"] == ".github/workflows/desktop.yml", "No matching main build")
    rid = str(job["id"])
    if job["status"] != "completed":
        run("gh", "run", "watch", rid, "--exit-status", "--interval", "15")
    check(api(f"actions/runs/{rid}")["conclusion"] == "success", "Desktop checks failed")
    artifacts = api(f"actions/runs/{rid}/artifacts")["artifacts"]
    bundles = [x for x in artifacts if x["name"] == "bundle-windows-x64" and not x["expired"]]
    check(len(bundles) == 1, "Expected one Windows artifact")
    item = bundles[0]
    data = sp.check_output(["gh", "api", f"repos/{REPO}/actions/artifacts/{item['id']}/zip"])
    check(digest(data) == item["digest"], "Artifact digest mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = [p for p in archive.namelist() if p.endswith(".exe")]
        check(len(files) == 1 and Path(files[0]).name == f"Ky_{VERSION}_x64-setup.exe",
              "Unexpected Windows package")
        dest.write_bytes(archive.read(files[0]))
    check(dest.read_bytes().startswith(b"MZ"), "Bad Windows executable")


def sign(file):
    run("kyvault", "run", "--env", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD=" +
        os.environ["KY_SIGN_PASSWORD_REF"], "--", "desktop/node_modules/.bin/tauri",
        "signer", "sign", "-f", os.environ["KY_SIGN_KEY_PATH"], "--app-version",
        VERSION, file, stdout=sp.DEVNULL)


def build(folder, head):
    check(platform.system() == "Darwin" and platform.machine() == "arm64", "Use Apple Silicon")
    windows(head, folder / WIN)
    run("npm", "ci", cwd=DESKTOP)
    run("npm", "run", "check", cwd=DESKTOP)
    run("npm", "run", "build", "--", "--bundles", "app,dmg", "--config",
        '{"bundle":{"createUpdaterArtifacts":false,"macOS":{"signingIdentity":"-"}}}',
        cwd=DESKTOP)
    bundle = DESKTOP / "src-tauri/target/release/bundle"
    app = bundle / "macos/Ky.app"
    run("codesign", "--verify", "--deep", "--strict", app)
    check(output("plutil", "-extract", "CFBundleShortVersionString", "raw",
                 app / "Contents/Info.plist") == VERSION, "Wrong Mac version")
    shutil.copyfile(bundle / "dmg" / DMG, folder / DMG)
    run("tar", "-czf", folder / MAC, "-C", app.parent, app.name,
        env=dict(os.environ, COPYFILE_DISABLE="1"))
    for file in (MAC, WIN):
        sign(folder / file)
    (folder / (WIN + ".sha256")).write_text(digest((folder / WIN).read_bytes())[7:] + "  " + WIN + "\n")
    check(not output("git", "status", "--porcelain") and output("git", "rev-parse", "HEAD") == head,
          "Build changed working tree")


def verify(folder):
    for file in (WIN, MAC):
        run("node", "desktop/scripts/verify-update.mjs", folder / file)
    checksum = (folder / (WIN + ".sha256")).read_text().split()
    check(checksum == [digest((folder / WIN).read_bytes())[7:], WIN], "Bad Windows checksum")


def release(folder, draft):
    info = json.loads(output("gh", "release", "view", TAG, "--json",
                             "assets,isDraft,tagName,publishedAt"))
    check(info["tagName"] == TAG and info["isDraft"] == draft, "Wrong release state")
    assets = {a["name"]: a for a in info["assets"]}
    for file in FILES:
        item = assets.get(file)
        check(item and item["state"].lower() == "uploaded"
              and item["digest"] == digest((folder / file).read_bytes()), f"Bad asset {file}")
    return info


def manifest(folder, info, notes):
    assets = {a["name"]: a["url"] for a in info["assets"]}
    platforms = {}
    for key, file in (("darwin-aarch64", MAC), ("windows-x86_64", WIN)):
        check(assets[file] == f"https://github.com/{REPO}/releases/download/{TAG}/{file}",
              "Unexpected download URL")
        platforms[key] = {"signature": (folder / (file + ".sig")).read_text().strip(),
                          "url": assets[file]}
    return dict(version=VERSION, notes=notes, pub_date=info["publishedAt"], platforms=platforms)


def sync(new, previous):
    old = previous["version"]
    docs = {p: p.read_text().replace(old, VERSION) for p in DOCS}
    for doc in docs.values():
        check(all(x in doc for x in (DMG, WIN, TAG)), "Missing download link")
    for path, text in docs.items():
        path.write_text(text)
    MANIFEST.write_text(json.dumps(new, ensure_ascii=False, indent=2) + "\n")
    if output("git", "status", "--porcelain", "--", MANIFEST, *DOCS):
        run("git", "commit", "-m", f"同步 Ky {VERSION} 双端更新签名和下载入口", "--", MANIFEST, *DOCS)
    bridge("branch", "main")
    run("node", "build.mjs", cwd="site")
    run("wrangler", "deploy", "--config", "./wrangler.toml", cwd="site")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["check", "prepare", "publish", "sync"])
    parser.add_argument("--notes", type=Path)
    args = parser.parse_args()
    previous = json.loads(MANIFEST.read_text())
    check(re.fullmatch(r"\d+\.\d+\.\d+", VERSION), "Invalid desktop version")
    check(json.loads((DESKTOP / "package.json").read_text())["version"] ==
          tomllib.loads((CONFIG.parent / "Cargo.toml").read_text())["package"]["version"] == VERSION,
          "Desktop versions differ")
    check(output("gh", "repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner") == REPO,
          "Wrong repository")
    fresh = args.mode in ("prepare", "publish")
    if args.mode == "sync":
        check(tuple(map(int, VERSION.split("."))) >= tuple(map(int, previous["version"].split("."))),
              "Refusing to roll back the update feed")
    if args.mode != "check":
        check(output("git", "branch", "--show-current") == "main"
              and not output("git", "status", "--porcelain"), "Use a clean main working tree")
    head = output("git", "rev-parse", "HEAD")
    if fresh:
        check(Path(os.environ["KY_SIGN_KEY_PATH"]).is_file() and os.environ["KY_SIGN_PASSWORD_REF"],
              "Configure local signing first")
        check(api("commits/main")["sha"] == head, "Push the release commit first")
        check(tuple(map(int, VERSION.split("."))) > tuple(map(int, previous["version"].split("."))),
              "The update version must increase")
    if args.mode in ("publish", "sync"):
        check(args.notes and args.notes.read_text().strip(), "Provide --notes")
        check(os.access(os.environ["VERIFIED_TRIGGER"], os.X_OK), "Missing release bridge")
    with tempfile.TemporaryDirectory() as directory:
        folder = Path(directory)
        if fresh:
            build(folder, head)
        else:
            run("gh", "release", "download", TAG, "--dir", folder,
                *[arg for name in FILES for arg in ("-p", name)])
        verify(folder)
        if args.mode == "prepare":
            return
        if args.mode == "publish":
            bridge("tag", TAG)
            run("gh", "release", "create", TAG, "--verify-tag", "--draft", "--target", head,
                "--notes-file", args.notes, *[folder / name for name in FILES])
            release(folder, True)
            bridge("github-release", TAG, "--publish-draft")
        info = release(folder, False)
        notes = previous["notes"] if args.mode == "check" else args.notes.read_text().strip()
        new = manifest(folder, info, notes)
        if args.mode == "check":
            check(new == previous, "Update manifest differs from published release")
        else:
            sync(new, previous)


if __name__ == "__main__":
    os.chdir(Path(__file__).resolve().parents[2])
    VERSION = json.loads(CONFIG.read_text())["version"]
    TAG = "desktop-v" + VERSION
    WIN = f"Ky_{VERSION}_windows_x64_preview.exe"
    DMG = f"Ky_{VERSION}_aarch64.dmg"
    FILES = (MAC, MAC + ".sig", DMG, WIN, WIN + ".sig", WIN + ".sha256")
    main()
