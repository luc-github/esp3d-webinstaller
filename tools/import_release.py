#!/usr/bin/env python3
"""Import a firmware release from an ESP3D-X ``installer/`` folder into the web installer.

Stdlib only. Default is a DRY RUN: it prints what would change and writes nothing.
Use ``--write`` to apply the changes.

What it does, for every build that has an entry ``<BUILD>/<version>`` in config.json
(plus any build given with ``--build``):

1. checks the build: every file of ``<BUILD>.json`` exists, fits the partition that
   starts at its offset (read from the build's ``partitions_*.bin``), files do not
   overlap, ``esp3dfw.bin`` equals the app binary;
2. copies the files of ``<BUILD>.json`` and ``<BUILD>.json`` itself to
   ``firmware/<BUILD>/<version>/``;
3. makes ``<BUILD>_<version>.zip`` (content: see ZIP_CONTENT below) and the debug
   symbols archive ``<BUILD>_<version>_symbols.zip`` (SYMBOLS_ZIP_CONTENT: the ``.elf``);
4. copies the release notes HTML (``--release-notes``) as ``releasenotes.html``;
5. updates config.json: the ``files`` list (names and offsets) of the version entry,
   from ``<BUILD>.json``, its ``downloadSymbols`` path, and the badge date of the card
   (``--date``). Nothing else.
   config.json is edited as text, so its layout is kept; the result is checked by
   parsing it again;
   With ``--new-version`` (G3, a new release such as a15), a card that has the build
   but no entry for ``--version`` first gets one, copied from its newest entry with the
   version string replaced (per-release keys such as ``eraseAllNote`` are not copied;
   ``--erase-all-note KEY`` sets one). The new entry becomes the only ``active`` one,
   tagged ``"new"``; the older entries get ``active: false``, no tag and
   ``enabled: false`` (U30: no rollback); the card's ``downloadFirmware`` points to the
   new zip. Builds without a visible card are skipped;
6. checks that every local file referenced in config.json exists (always), and,
   with ``--live``, that it answers HTTP 200 on the live site (HEAD only).

Example (dry run):
    python tools/import_release.py --installer ../Luc-Pibot-cnc-pendant-firmware/installer \\
        --version 2.0.0a14 --release-notes notes.html --date 2026/12/20
"""

from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
import zlib
from pathlib import Path

# Content of <BUILD>_<version>.zip: (glob pattern in installer/<BUILD>/, kind).
# kind "file": matching files at the top level; kind "dir": a whole folder, recursively.
# Change this list if ESP3D-X decides another zip content (questions Q5/Q6).
ZIP_CONTENT = [
    ("esp3dfw.bin", "file"),
    ("ui_resources_*.bin", "file"),  # U28: ready UI resources image, for SD-card updates
    ("ui_resources_kit", "dir"),
]
# Content of <BUILD>_<version>_symbols.zip (U29/U35): debug symbols, kept out of the main
# download. config.json gets "downloadSymbols" on the version entry.
SYMBOLS_ZIP_CONTENT = [
    ("*.elf", "file"),
]
SYMBOLS_ZIP_SUFFIX = "_symbols"
RELEASE_NOTES_NAME = "releasenotes.html"
LIVE_SITE = "https://webinstaller.esp3d.io/"
BOOTLOADER_OFFSET = 0x1000
PARTITION_TABLE_MAX = 0xC00  # 3 KB, ESP-IDF partition table size
PARTITION_MAGIC = 0x50AA  # bytes AA 50, little endian
BADGE_DATE_RE = re.compile(r"\d{4}/\d{2}/\d{2}")
IMAGE_KEYS = ("image", "bootGuideImage", "icon_left", "icon_right", "badgeImage")


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.changes: list[str] = []

    def error(self, msg: str) -> None:
        self.errors.append(msg)
        print(f"  ERROR: {msg}")

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)
        print(f"  warning: {msg}")

    def change(self, msg: str) -> None:
        self.changes.append(msg)
        print(f"  change: {msg}")

    @staticmethod
    def info(msg: str) -> None:
        print(f"  {msg}")


# ---------------------------------------------------------------- helpers

def md5_file(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def crc32_file(path: Path) -> int:
    crc = 0
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            crc = zlib.crc32(chunk, crc)
    return crc


def same_file(a: Path, b: Path) -> bool:
    return a.is_file() and b.is_file() and a.stat().st_size == b.stat().st_size and md5_file(a) == md5_file(b)


def parse_partitions(path: Path) -> list[dict]:
    """Decode an ESP-IDF binary partition table (32-byte entries)."""
    data = path.read_bytes()
    parts = []
    for pos in range(0, len(data) - 31, 32):
        magic, ptype, subtype, offset, size = struct.unpack_from("<HBBII", data, pos)
        if magic != PARTITION_MAGIC:
            break  # 0xEBEB = MD5 entry, 0xFFFF = end of table
        label = data[pos + 12:pos + 28].split(b"\0", 1)[0].decode("ascii", "replace")
        parts.append({"label": label, "type": ptype, "subtype": subtype, "offset": offset, "size": size})
    return parts


def as_int(offset) -> int:
    return int(offset, 0) if isinstance(offset, str) else int(offset)


def hex_offset(value: int) -> str:
    return f"0x{value:X}"  # config.json style: 0xC000


def zip_sources(build_dir: Path, content=None) -> list[tuple[Path, str]]:
    """List (source file, name in zip) according to content (default ZIP_CONTENT)."""
    out: list[tuple[Path, str]] = []
    top = sorted(p.name for p in build_dir.iterdir())
    for pattern, kind in (ZIP_CONTENT if content is None else content):
        names = fnmatch.filter(top, pattern)
        if not names:
            raise FileNotFoundError(f"zip content '{pattern}' not found in {build_dir}")
        for name in names:
            src = build_dir / name
            if kind == "file" and src.is_file():
                out.append((src, name))
            elif kind == "dir" and src.is_dir():
                for f in sorted(src.rglob("*")):
                    if f.is_file() and "__pycache__" not in f.parts:
                        out.append((f, f.relative_to(build_dir).as_posix()))
            else:
                raise FileNotFoundError(f"zip content '{name}' is not a {kind} in {build_dir}")
    return out


def zip_matches(zip_path: Path, sources: list[tuple[Path, str]]) -> bool:
    """True if the existing zip holds exactly these names with the same CRC."""
    if not zip_path.is_file():
        return False
    try:
        with zipfile.ZipFile(zip_path) as z:
            current = {i.filename: i.CRC for i in z.infolist() if not i.is_dir()}
    except zipfile.BadZipFile:
        return False
    if set(current) != {name for _, name in sources}:
        return False
    return all(crc32_file(src) == current[name] for src, name in sources)


def write_zip(zip_path: Path, sources: list[tuple[Path, str]]) -> None:
    fd, tmp = tempfile.mkstemp(suffix=".zip", dir=zip_path.parent)
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for src, name in sources:
                z.write(src, name)
        os.replace(tmp, zip_path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


# ---------------------------------------------------------------- config.json

def find_entries(config: dict, version: str) -> dict[str, tuple[int, int]]:
    """Map BUILD -> (project index, version index) for entries with root <BUILD>/<version>."""
    found = {}
    for pi, proj in enumerate(config.get("projects", [])):
        for vi, ver in enumerate(proj.get("versions", []) or []):
            root = ((ver.get("firmware") or {}).get("root") or "").strip("/")
            if root.endswith("/" + version):
                found[root[: -len(version) - 1]] = (pi, vi)
    return found


def card_span(text: str, config: dict, pi: int) -> tuple[int, int]:
    """Text span of project pi: from its "id" to the "id" of the next project."""
    ids = [p["id"] for p in config["projects"]]
    start = text.find(f'"id": "{ids[pi]}"')
    if start < 0:
        raise ValueError(f"card id {ids[pi]} not found as text")
    end = len(text)
    if pi + 1 < len(ids):
        nxt = text.find(f'"id": "{ids[pi + 1]}"', start)
        if nxt > 0:
            end = nxt
    return start, end


def edit_files_block(text: str, root: str, files: list[dict]) -> str:
    """Replace the "files": [...] array that follows "root": "<root>"."""
    m = re.search(r'"root"\s*:\s*"' + re.escape(root) + r'/?"', text)
    if not m:
        raise ValueError(f'"root": "{root}" not found as text')
    fm = re.compile(r'("files"\s*:\s*\[)(.*?)(\r?\n([ \t]*)\])', re.S).search(text, m.end())
    nxt_root = text.find('"root"', m.end())
    if not fm or (0 <= nxt_root < fm.start()):
        raise ValueError(f'"files" array after root {root} not found')
    nl = "\r\n" if "\r\n" in fm.group(3) else "\n"
    first = re.search(r"\n([ \t]*)\{", fm.group(2))
    indent = first.group(1) if first else fm.group(4) + "  "
    lines = [f'{indent}{{ "file": {json.dumps(f["file"])}, "offset": "{hex_offset(as_int(f["offset"]))}" }}' for f in files]
    return text[: fm.start(2)] + nl + ("," + nl).join(lines) + text[fm.start(3):]


def edit_version_key(text: str, root: str, key: str, value: str) -> str:
    """Set a string key of the version entry whose firmware root is <root>.

    The key is replaced if present; otherwise it is added on its own line just after
    the entry's "downloadFirmware" line, with the same indentation.
    """
    m = re.search(r'"root"\s*:\s*"' + re.escape(root) + r'/?"', text)
    if not m:
        raise ValueError(f'"root": "{root}" not found as text')
    # the version entry starts at its "id"; its keys come before "firmware"/"root"
    vstart = text.rfind('"id"', 0, m.start())
    if vstart < 0:
        raise ValueError(f"version entry of root {root} not found")
    lit = json.dumps(value, ensure_ascii=False)
    km = re.compile(r'"' + re.escape(key) + r'"\s*:\s*("(?:[^"\\]|\\.)*")').search(text, vstart, m.start())
    if km:
        return text[: km.start(1)] + lit + text[km.end(1):]
    dm = re.compile(r'^([ \t]*)"downloadFirmware"\s*:\s*"(?:[^"\\]|\\.)*",?[ \t]*\r?$', re.M).search(text, vstart, m.start())
    if not dm:
        raise ValueError(f'"downloadFirmware" of the version with root {root} not found')
    if not dm.group(0).rstrip().endswith(","):
        raise ValueError(f'"downloadFirmware" is the last key of the version with root {root}; add {key} by hand')
    line_end = text.index("\n", dm.end()) + 1
    nl = "\r\n" if text[line_end - 2: line_end] == "\r\n" else "\n"
    return text[:line_end] + f'{dm.group(1)}"{key}": {lit},{nl}' + text[line_end:]


def object_span(text: str, pos: int) -> tuple[int, int]:
    """Span [start, end) of the JSON object whose opening brace is the last '{' before pos."""
    start = text.rindex("{", 0, pos)
    depth, i = 0, start
    while True:
        ch = text[i]
        if ch == '"':
            i += 1
            while text[i] != '"':
                i += 2 if text[i] == "\\" else 1
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return start, i + 1
        i += 1


def version_span(text: str, root: str) -> tuple[int, int]:
    """Span of the version object whose firmware root is <root>."""
    m = re.search(r'"root"\s*:\s*"' + re.escape(root) + r'/?"', text)
    if not m:
        raise ValueError(f'"root": "{root}" not found as text')
    vid = text.rfind('"id"', 0, m.start())
    if vid < 0:
        raise ValueError(f"version entry of root {root} not found")
    return object_span(text, vid)


def set_key_in_span(text: str, span: tuple[int, int], key: str, literal: str, after: str = "version") -> str:
    """Set key to a JSON literal inside the object span: replace the value, or add the key
    on its own line after the line of key <after> (same indentation)."""
    s, e = span
    km = re.compile(r'"' + re.escape(key) + r'"\s*:\s*("(?:[^"\\]|\\.)*"|true|false|null|-?\d+)').search(text, s, e)
    if km:
        return text[: km.start(1)] + literal + text[km.end(1):]
    am = re.compile(r'^([ \t]*)"' + re.escape(after) + r'"\s*:\s*[^\n]*,[ \t]*\r?$', re.M).search(text, s, e)
    if not am:
        raise ValueError(f'"{after}" line not found to add "{key}"')
    line_end = text.index("\n", am.end()) + 1
    nl = "\r\n" if text[line_end - 2: line_end] == "\r\n" else "\n"
    return text[:line_end] + f'{am.group(1)}"{key}": {literal},{nl}' + text[line_end:]


def drop_key_in_span(text: str, span: tuple[int, int], key: str) -> str:
    """Remove the whole line of a key inside the object span (the line must end with a comma)."""
    s, e = span
    km = re.compile(r'^[ \t]*"' + re.escape(key) + r'"\s*:[^\n]*,[ \t]*\r?\n', re.M).search(text, s, e)
    if not km:
        return text
    return text[: km.start()] + text[km.end():]


# keys of a version entry that belong to one release only: never copied to a new version
PER_RELEASE_KEYS = ("active", "versionTag", "eraseAllNote", "enabled", "downloadSymbols")


def add_new_version(text: str, config: dict, build: str, version: str, erase_note, rep: Report) -> str:
    """G3: add <version> to the card that has <build>, copied from its newest entry; make it the
    only active / "new" version, hide the older ones (U30), point the card download to it.
    Returns the edited text; config is updated the same way (checked by the caller)."""
    cards = [(pi, p) for pi, p in enumerate(config["projects"])
             if not p.get("hidden") and any(((v.get("firmware") or {}).get("root") or "").strip("/").startswith(build + "/")
                                            for v in p.get("versions") or [])]
    if len(cards) != 1:
        rep.error(f"{build}: --new-version needs exactly one visible card with a {build}/<version> entry, found {len(cards)}; add the card by hand")
        return text
    pi, proj = cards[0]
    versions = proj["versions"]
    tvi = len(versions) - 1  # newest = last entry
    tmpl = versions[tvi]
    old_id = tmpl.get("id") or tmpl.get("version")
    if not old_id or old_id == version:
        rep.error(f"{build}: cannot copy a new entry from version {old_id!r}")
        return text
    troot = tmpl["firmware"]["root"].strip("/")
    if troot != f"{build}/{old_id}":
        rep.error(f"{build}: newest entry root {troot!r} does not follow <BUILD>/<version>; add the version by hand")
        return text

    # 1. new entry: the newest one with the version string replaced, per-release keys dropped
    s, e = version_span(text, troot)
    block = text[s:e].replace(old_id, version)
    for key in PER_RELEASE_KEYS:
        block = drop_key_in_span(block, (0, len(block)), key)
    block = set_key_in_span(block, (0, len(block)), "active", "true")
    block = set_key_in_span(block, (0, len(block)), "versionTag", '"new"', after="active")
    if erase_note:
        block = set_key_in_span(block, (0, len(block)), "eraseAllNote", json.dumps(erase_note), after="version")
    line_start = text.rindex("\n", 0, s) + 1
    indent = text[line_start:s]
    nl = "\r\n" if text[line_start - 2: line_start] == "\r\n" else "\n"
    text = text[:e] + "," + nl + indent + block + text[e:]

    def swap(value):
        if isinstance(value, str):
            return value.replace(old_id, version)
        if isinstance(value, dict):
            return {k: swap(v) for k, v in value.items()}
        if isinstance(value, list):
            return [swap(v) for v in value]
        return value
    new = {k: swap(v) for k, v in tmpl.items() if k not in PER_RELEASE_KEYS}
    new["active"] = True
    new["versionTag"] = "new"
    if erase_note:
        new["eraseAllNote"] = erase_note
    rep.change(f"config.json {proj['id']}: add version {version} (copied from {old_id}), active, tag \"new\"")

    # 2. older versions: not active, no tag, hidden (U30)
    for v in versions:
        if v.get("versionTag") is None and v.get("active") is False and v.get("enabled") is False:
            continue  # already an old, hidden version
        root = ((v.get("firmware") or {}).get("root") or "").strip("/")
        span = version_span(text, root)
        if v.get("versionTag") is not None:
            text = drop_key_in_span(text, span, "versionTag")
            span = version_span(text, root)
            del v["versionTag"]
        if v.get("active") is not False:
            text = set_key_in_span(text, span, "active", "false")
            span = version_span(text, root)
            v["active"] = False
        if v.get("enabled") is not False:
            text = set_key_in_span(text, span, "enabled", "false")
            v["enabled"] = False
        rep.change(f"config.json {proj['id']}: version {v.get('id')} -> active false, no tag, enabled false (U30)")
    versions.append(new)

    # 3. card-level download link
    if proj.get("downloadFirmware") and new.get("downloadFirmware") and proj["downloadFirmware"] != new["downloadFirmware"]:
        cs, ce = card_span(text, config, pi)
        lit = json.dumps(proj["downloadFirmware"])
        last = text.rfind('"downloadFirmware": ' + lit, cs, ce)  # card-level key comes after "versions"
        if last < 0:
            rep.error(f"{proj['id']}: card downloadFirmware not found as text")
        else:
            pos = last + len('"downloadFirmware": ')
            text = text[:pos] + json.dumps(new["downloadFirmware"]) + text[pos + len(lit):]
            rep.change(f"config.json {proj['id']}: card downloadFirmware -> {new['downloadFirmware']}")
            proj["downloadFirmware"] = new["downloadFirmware"]
    return text


def edit_badge(text: str, span: tuple[int, int], old: str, new: str) -> str:
    start, end = span
    b = text.find('"badge"', start, end)
    if b < 0:
        raise ValueError("badge not found as text")
    old_lit = json.dumps(old, ensure_ascii=False)
    pos = text.find(old_lit, b, end)
    if pos < 0:
        raise ValueError(f"badge text {old_lit} not found")
    return text[:pos] + json.dumps(new, ensure_ascii=False) + text[pos + len(old_lit):]


# ---------------------------------------------------------------- per build

def check_build(build: str, bdir: Path, rep: Report) -> dict | None:
    """Check one installer/<BUILD>/ folder. Returns its manifest, or None on fatal error."""
    man_path = bdir / f"{build}.json"
    if not man_path.is_file():
        rep.error(f"{build}: manifest {man_path.name} missing in {bdir}")
        return None
    manifest = json.loads(man_path.read_text(encoding="utf-8"))
    files = manifest.get("files", [])
    for f in files:
        if not (bdir / f["file"]).is_file():
            rep.error(f"{build}: {f['file']} (in manifest) missing in {bdir}")
            return None

    table_offset = None
    parts: list[dict] = []
    for f in files:
        if f["file"].startswith("partitions"):
            table_offset = as_int(f["offset"])
            parts = parse_partitions(bdir / f["file"])
    if not parts:
        rep.error(f"{build}: no partition table (partitions*.bin) in the manifest, or it is empty")
        return None
    rep.info("partitions: " + ", ".join(f"{p['label']}@{hex_offset(p['offset'])}+{hex_offset(p['size'])}" for p in parts))

    spans = []
    for f in files:
        off = as_int(f["offset"])
        size = (bdir / f["file"]).stat().st_size
        if off == BOOTLOADER_OFFSET:
            limit, where = table_offset - off, "space before the partition table"
        elif off == table_offset:
            limit, where = PARTITION_TABLE_MAX, "partition table"
        else:
            p = next((p for p in parts if p["offset"] == off), None)
            if p is None:
                rep.error(f"{build}: {f['file']} at {hex_offset(off)} does not start a partition")
                continue
            limit, where = p["size"], f"partition '{p['label']}'"
        status = "OK" if size <= limit else "TOO BIG"
        rep.info(f"{f['file']:<38} {hex_offset(off):>9} {size:>9} B / {limit:>9} B  {status:<7} {where}")
        if size > limit:
            rep.error(f"{build}: {f['file']} is {size} B, larger than {where} ({limit} B)")
        spans.append((off, off + size, f["file"]))
    spans.sort()
    for (_, a1, an), (b0, _, bn) in zip(spans, spans[1:]):
        if a1 > b0:
            rep.error(f"{build}: {an} overlaps {bn}")

    app = next((f for f in files if f["file"].startswith("firmware")), None)
    esp3dfw = bdir / "esp3dfw.bin"
    if app and esp3dfw.is_file() and not same_file(esp3dfw, bdir / app["file"]):
        rep.warn(f"{build}: esp3dfw.bin differs from {app['file']}")
    return manifest


def import_build(build: str, args, config: dict, entry, text: str, rep: Report) -> str:
    """Check, copy, zip one build; return the (possibly) edited config.json text."""
    print(f"\n== {build}")
    bdir = args.installer / build
    if not bdir.is_dir():
        rep.error(f"{build}: folder {bdir} not found")
        return text
    manifest = check_build(build, bdir, rep)
    if manifest is None:
        return text
    dest = args.root / "firmware" / build / args.version

    # copy the flashed files and the manifest
    names = [f["file"] for f in manifest["files"]] + [f"{build}.json"]
    for name in names:
        src, dst = bdir / name, dest / name
        if same_file(src, dst):
            rep.info(f"same      {name}")
            continue
        old = f"{dst.stat().st_size} B" if dst.is_file() else "new"
        rep.change(f"{build}/{args.version}/{name}: copy ({old} -> {src.stat().st_size} B)")
        if args.write:
            dest.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)

    # download zip, then the debug symbols zip (U35)
    symbols_ok = False
    for suffix, content in (("", ZIP_CONTENT), (SYMBOLS_ZIP_SUFFIX, SYMBOLS_ZIP_CONTENT)):
        zip_path = dest / f"{build}_{args.version}{suffix}.zip"
        try:
            sources = zip_sources(bdir, content)
        except FileNotFoundError as e:
            rep.error(f"{build}: {e}")
            continue
        if suffix:
            symbols_ok = True
        listing = ", ".join(sorted({name.split("/")[0] + ("/" if "/" in name else "") for _, name in sources}))
        if zip_matches(zip_path, sources):
            rep.info(f"same      {zip_path.name} ({len(sources)} files: {listing})")
        else:
            raw = sum(s.stat().st_size for s, _ in sources)
            action = "rebuild" if zip_path.exists() else "create"
            rep.change(f"{build}/{args.version}/{zip_path.name}: {action} ({len(sources)} files, {raw} B uncompressed: {listing})")
            if args.write:
                dest.mkdir(parents=True, exist_ok=True)
                write_zip(zip_path, sources)

    # release notes
    rn_dst = dest / RELEASE_NOTES_NAME
    if args.release_notes:
        if same_file(args.release_notes, rn_dst):
            rep.info(f"same      {RELEASE_NOTES_NAME}")
        else:
            rep.change(f"{build}/{args.version}/{RELEASE_NOTES_NAME}: copy from {args.release_notes.name}")
            if args.write:
                dest.mkdir(parents=True, exist_ok=True)
                shutil.copy2(args.release_notes, rn_dst)
    elif not rn_dst.is_file():
        rep.warn(f"{build}: no {RELEASE_NOTES_NAME} in the target and no --release-notes given")

    # config.json entry
    if entry is None:
        rep.warn(f"{build}: no config.json entry with root {build}/{args.version}; add the card by hand")
        return text
    pi, vi = entry
    fw = config["projects"][pi]["versions"][vi]["firmware"]
    current = [(f["file"], as_int(f["offset"])) for f in fw.get("files", [])]
    wanted = [(f["file"], as_int(f["offset"])) for f in manifest["files"]]
    if current == wanted:
        rep.info("config.json files and offsets match the manifest")
    else:
        rep.change(f"config.json {config['projects'][pi]['id']} {args.version} files: {current} -> {wanted}")
        text = edit_files_block(text, fw["root"], manifest["files"])
        fw["files"] = [{"file": n, "offset": hex_offset(o)} for n, o in wanted]
    if symbols_ok:
        ver = config["projects"][pi]["versions"][vi]
        want = f"firmware/{build}/{args.version}/{build}_{args.version}{SYMBOLS_ZIP_SUFFIX}.zip"
        if ver.get("downloadSymbols") == want:
            rep.info("config.json downloadSymbols already set")
        else:
            rep.change(f"config.json {config['projects'][pi]['id']} {args.version} downloadSymbols: {ver.get('downloadSymbols')!r} -> {want!r}")
            text = edit_version_key(text, fw["root"], "downloadSymbols", want)
            ver["downloadSymbols"] = want
    for key, val in (manifest.get("meta") or {}).items():
        have = (fw.get("meta") or {}).get(key)
        if have != val:
            rep.warn(f"{build}: config.json meta.{key} = {have!r}, manifest has {val!r} (not changed)")
    return text


def update_badges(text: str, config: dict, entries: dict, date: str, rep: Report) -> str:
    for pi in sorted({pi for pi, _ in entries.values()}):
        proj = config["projects"][pi]
        badge = proj.get("badge") or {}
        for lang, old in list(badge.items()):
            if not BADGE_DATE_RE.search(old):
                rep.warn(f"{proj['id']}: badge.{lang} has no YYYY/MM/DD date: {old!r}")
                continue
            new = BADGE_DATE_RE.sub(date, old)
            if new == old:
                rep.info(f"{proj['id']} badge.{lang} already {date}")
                continue
            rep.change(f"config.json {proj['id']} badge.{lang}: {old!r} -> {new!r}")
            text = edit_badge(text, card_span(text, config, pi), old, new)
            badge[lang] = new
    return text


# ---------------------------------------------------------------- link check

def local_refs(config: dict) -> list[tuple[str, str]]:
    """(where, site-relative path) for every file of the site that config.json refers to."""
    refs = []
    for proj in config.get("projects", []):
        pid = proj.get("id", "?")
        for key in IMAGE_KEYS + ("downloadFirmware",):
            val = proj.get(key)
            if val and not str(val).startswith("http"):
                refs.append((f"{pid}.{key}", val))
        for ver in proj.get("versions", []) or []:
            where = f"{pid}/{ver.get('id', '?')}"
            for key in ("downloadFirmware", "downloadSymbols"):
                if ver.get(key):
                    refs.append((f"{where}.{key}", ver[key]))
            rn = ver.get("releaseNotes") or ""
            if rn.startswith(LIVE_SITE):
                refs.append((f"{where}.releaseNotes", rn[len(LIVE_SITE):]))
            elif rn and not rn.startswith("http"):
                refs.append((f"{where}.releaseNotes", rn))
            fw = ver.get("firmware") or {}
            for f in fw.get("files", []):
                refs.append((f"{where}.files", f"firmware/{fw.get('root', '').strip('/')}/{f['file']}"))
    return refs


def link_check(config: dict, root: Path, live: bool) -> list[str]:
    problems = []
    refs = local_refs(config)
    print(f"\n== Link check: {len(refs)} references, local root {root}")
    local_missing = 0
    for where, rel in refs:
        if not (root / rel).is_file():
            local_missing += 1
            problems.append(f"local missing: {rel}  ({where})")
    if live:
        print(f"   live check (HTTP HEAD) against {LIVE_SITE}")
        for where, rel in refs:
            url = LIVE_SITE + rel
            req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "esp3d-webinstaller-link-check"})
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    code = r.status
            except urllib.error.HTTPError as e:
                code = e.code
            except OSError as e:
                code = f"error {e}"
            if code != 200:
                problems.append(f"live {code}: {url}  ({where})")
    for p in problems:
        print(f"  {p}")
    print(f"   {len(refs) - local_missing}/{len(refs)} references found locally")
    return problems


# ---------------------------------------------------------------- main

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Import an ESP3D-X release into the web installer (dry run by default).")
    ap.add_argument("--installer", type=Path, help="ESP3D-X installer/ folder (one folder per build)")
    ap.add_argument("--version", help="release version, e.g. 2.0.0a14 (folder name under firmware/<BUILD>/)")
    ap.add_argument("--release-notes", type=Path, help="HTML file copied as releasenotes.html to every build folder")
    ap.add_argument("--date", help="badge date YYYY/MM/DD, set on every card that has this version")
    ap.add_argument("--build", action="append", default=[], help="also import this build (repeatable); default: the builds with a config.json entry for --version")
    ap.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="web installer root (default: this repository)")
    ap.add_argument("--write", action="store_true", help="apply the changes (default: dry run, nothing written)")
    ap.add_argument("--check-only", action="store_true", help="only run the link check on --root")
    ap.add_argument("--live", action="store_true", help="link check also against the live site (HTTP HEAD only)")
    ap.add_argument("--new-version", action="store_true",
                    help="add --version to every card that has the build but not this version (copied from its newest entry); "
                         "the new version becomes the only active one, tagged \"new\"; older versions are hidden (U30)")
    ap.add_argument("--erase-all-note", metavar="LANG_KEY",
                    help="with --new-version: set eraseAllNote (a lang/*.json key) on the new version entries")
    args = ap.parse_args(argv)

    args.root = args.root.resolve()
    cfg_path = args.root / "config.json"
    with open(cfg_path, encoding="utf-8", newline="") as f:
        text = f.read()
    config = json.loads(text)

    if args.check_only:
        return 1 if link_check(config, args.root, args.live) else 0

    if not args.installer or not args.version:
        ap.error("--installer and --version are required (or use --check-only)")
    if args.date and not re.fullmatch(r"\d{4}/\d{2}/\d{2}", args.date):
        ap.error("--date must be YYYY/MM/DD")
    if args.release_notes and not args.release_notes.is_file():
        ap.error(f"--release-notes {args.release_notes} not found")
    args.installer = args.installer.resolve()

    print("WRITE" if args.write else "DRY RUN (nothing is written; add --write to apply)")
    print(f"installer: {args.installer}\nroot:      {args.root}\nversion:   {args.version}")
    rep = Report()
    original = text
    if args.erase_all_note and not args.new_version:
        ap.error("--erase-all-note needs --new-version")
    if args.new_version:
        print("\n== New version entries")
        have = find_entries(config, args.version)
        wanted = {p.name for p in args.installer.iterdir() if p.is_dir()} | set(args.build)
        for build in sorted(wanted - set(have)):
            if not any(((v.get("firmware") or {}).get("root") or "").strip("/").startswith(build + "/")
                       for p in config["projects"] if not p.get("hidden") for v in p.get("versions") or []):
                continue  # no visible card for this build (grbl, other boards...): skipped below
            text = add_new_version(text, config, build, args.version, args.erase_all_note, rep)
    entries = find_entries(config, args.version)
    builds = sorted(set(entries) | set(args.build))
    if not builds:
        print(f"No config.json entry has a firmware root ending in /{args.version}; give builds with --build.")
        return 1
    for name in sorted(p.name for p in args.installer.iterdir() if p.is_dir()):
        if name not in builds:
            print(f"skipped (no config.json entry for {args.version}, not in --build): {name}")

    for build in builds:
        text = import_build(build, args, config, entries.get(build), text, rep)
    if args.date:
        print("\n== Badges")
        text = update_badges(text, config, entries, args.date, rep)

    if text != original:
        if json.loads(text) != config:  # the text edits must give exactly the intended data
            rep.error("config.json text edit does not match the intended change; config.json not written")
            text = original
        elif args.write:
            with open(cfg_path, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            print(f"\nconfig.json written ({cfg_path})")

    problems = link_check(json.loads(text), args.root, args.live)
    if not args.write and rep.changes:
        print("   (dry run: files are checked as they are now, before any copy)")

    print(f"\n== Summary: {len(builds)} builds, {len(rep.changes)} changes {'applied' if args.write else 'to apply'}, "
          f"{len(rep.warnings)} warnings, {len(rep.errors)} errors, {len(problems)} link problems")
    return 1 if rep.errors else 0


if __name__ == "__main__":
    sys.exit(main())
