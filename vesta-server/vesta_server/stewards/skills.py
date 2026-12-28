"""Skills: knowledge a steward loads when it needs it.

A skill has the shape of an Agent Skill as Claude uses it: a folder whose
``SKILL.md`` opens with front matter naming the skill (``name``) and saying when
it applies (``description``), followed by instructions, plus any further files
the instructions point at (references, scripts). A skill exported here is such
a folder in a zip; a folder made for Claude imports as it is.

What a skill is **not**: a grant. It names no tool and widens nothing. A
steward that lists a skill sees its name and description in its system prompt
and reads the files through ``skill_read`` (``READ_ONLY``) when it decides it
needs them. A script a skill carries is text until a steward that holds a
shell tool sends it to a machine; the server never runs one.

Three parts, each a section below:

* **The bundle** — parsing ``SKILL.md`` front matter, checking names, paths and
  sizes (:func:`bundle_from_files`), and the zip form (:func:`files_from_zip`,
  :func:`zip_of`). Files are UTF-8 text; a binary file is not part of a skill.
* **The store** — one table, ``skills``, on the shared DB file
  (:class:`SkillStore`).
* **The tool** — ``skill_read`` (:class:`SkillReader`), answering from the
  snapshot a run took at its start, so a skill edited while a run is in flight
  never changes what that run reads.

A skill's :attr:`Skill.content_hash` is part of every listing steward's
effective hash (``spec.effective_hash``): editing a skill is editing every
steward that lists it.

Dependency discipline: stdlib, ``aiosqlite``, :mod:`vesta_server.store` and the
tool's name from :mod:`vesta_server.toolloop`.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import stat
import zipfile
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import aiosqlite

from ..store import DEFAULT_DB_PATH, _begin_immediate, _configure_connection, write_lock, writes
from ..toolloop import SKILL_READ_TOOL

__all__ = [
    "LIMITS",
    "NAME_RE",
    "SKILL_FILE",
    "SKILL_READ_TOOL",
    "Skill",
    "SkillError",
    "SkillReader",
    "SkillRow",
    "SkillStore",
    "bundle_from_files",
    "files_from_zip",
    "parse_front_matter",
    "skills_brief",
    "zip_of",
]


#: The file every skill has, at its root.
SKILL_FILE = "SKILL.md"

#: A skill's name: lower-case letters, digits and single hyphens, as Agent Skills name them.
NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")

#: Names the dashboard routes use for themselves (``#/stewards/skills/new``).
RESERVED_NAMES = frozenset({"new"})

#: One path segment of a file in a skill. No ``.``/``..``, no separators.
_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._ -]*$")

#: The bounds of a skill. Shown to the editor.
LIMITS: Mapping[str, int] = {
    "name_max": 64,
    "description_max": 1024,
    "files_max": 64,
    "path_max": 200,
    "depth_max": 8,
    "file_bytes_max": 256 * 1024,
    "total_bytes_max": 1024 * 1024,
}

#: Zip members that are packaging noise, not part of a skill.
_ZIP_NOISE = re.compile(r"(^|/)(__MACOSX|\.DS_Store|Thumbs\.db)(/|$)")


class SkillError(ValueError):
    """A skill that must not be stored, with every reason at once.

    ``errors`` are ``{"field", "error"}`` like the steward builder's, where
    ``field`` is ``name``, ``description`` or ``files[<path>]``.
    """

    def __init__(self, errors: Iterable[Mapping[str, str]]) -> None:
        self.errors = [dict(e) for e in errors]
        super().__init__("; ".join(f"{e['field']}: {e['error']}" for e in self.errors))


@dataclass(frozen=True)
class Skill:
    """One skill: its files, and what its ``SKILL.md`` says it is."""

    name: str
    description: str
    #: Path → UTF-8 text. Always holds :data:`SKILL_FILE`.
    files: Mapping[str, str]

    @property
    def content_hash(self) -> str:
        """Fingerprint of every file, the one thing a steward's hash takes from a skill."""

        canonical = json.dumps(dict(sorted(self.files.items())), separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    @property
    def body(self) -> str:
        """``SKILL.md`` after its front matter."""

        return parse_front_matter(self.files[SKILL_FILE])[1]

    def paths(self) -> list[str]:
        return sorted(self.files)


# -- the bundle -----------------------------------------------------------------


def _scalar(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        inner = value[1:-1]
        return inner.replace("''", "'") if value[0] == "'" else inner.replace('\\"', '"')
    return value


def parse_front_matter(text: str) -> tuple[dict[str, str], str]:
    """``(top-level keys, body)`` of a ``SKILL.md``; ``({}, text)`` without front matter.

    A deliberately small reader for the part of YAML front matter skills use:
    ``key: value`` lines, quoted values, a value continued on indented lines,
    and ``|``/``>`` block values. Nested mappings (``metadata:``) are kept as
    their raw text; nothing here evaluates anything.
    """

    lines = text.replace("\r\n", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    try:
        end = next(i for i in range(1, len(lines)) if lines[i].strip() == "---")
    except StopIteration:
        return {}, text
    keys: dict[str, str] = {}
    current: str | None = None
    block: str | None = None
    parts: list[str] = []

    def close() -> None:
        if current is None:
            return
        if block == "|":
            keys[current] = "\n".join(parts).strip("\n")
        else:
            keys[current] = " ".join(p.strip() for p in parts if p.strip())

    for line in lines[1:end]:
        if line[:1] in (" ", "\t") or not line.strip():
            if current is not None:
                parts.append(line.strip() if block != "|" else line.lstrip())
            continue
        key, sep, value = line.partition(":")
        if not sep or not re.fullmatch(r"[A-Za-z0-9_-]+", key.strip()):
            continue
        close()
        current, parts = key.strip(), []
        value = value.strip()
        if value in ("|", "|-", ">", ">-"):
            block = value[0]
        else:
            block = None
            parts.append(_scalar(value))
    close()
    body = "\n".join(lines[end + 1:]).lstrip("\n")
    return {k: _scalar(v) if "\n" not in v else v for k, v in keys.items()}, body


def _path_problem(path: str) -> str | None:
    if not path or len(path) > LIMITS["path_max"]:
        return f"a path is 1 to {LIMITS['path_max']} characters"
    segments = path.split("/")
    if len(segments) > LIMITS["depth_max"]:
        return f"at most {LIMITS['depth_max']} folders deep"
    for seg in segments:
        if not _SEGMENT_RE.fullmatch(seg) or seg.strip() != seg:
            return "letters, digits, '.', '_', '-' and spaces only; no empty, '.' or '..' part"
    return None


def bundle_from_files(files: Mapping[str, Any]) -> Skill:
    """Read ``files`` (path → text) as a skill, or raise :class:`SkillError` with every reason."""

    errors: list[dict[str, str]] = []
    if not isinstance(files, Mapping):
        raise SkillError([{"field": "files", "error": "files must be an object of path to text"}])
    if len(files) > LIMITS["files_max"]:
        errors.append({"field": "files", "error": f"at most {LIMITS['files_max']} files"})
    clean: dict[str, str] = {}
    total = 0
    for path, content in files.items():
        field = f"files[{path}]"
        if not isinstance(path, str):
            errors.append({"field": "files", "error": "every path is text"})
            continue
        problem = _path_problem(path)
        if problem is not None:
            errors.append({"field": field, "error": problem})
            continue
        if not isinstance(content, str):
            errors.append({"field": field, "error": "a file's content is text"})
            continue
        size = len(content.encode("utf-8"))
        if size > LIMITS["file_bytes_max"]:
            errors.append({"field": field, "error": f"at most {LIMITS['file_bytes_max'] // 1024} KiB"})
        total += size
        clean[path] = content
    if total > LIMITS["total_bytes_max"]:
        errors.append({"field": "files", "error": f"at most {LIMITS['total_bytes_max'] // 1024} KiB in all"})
    lowered: dict[str, str] = {}
    for path in clean:
        other = lowered.setdefault(path.lower(), path)
        if other != path:
            errors.append({"field": f"files[{path}]", "error": f"differs from {other} only in case"})
    name = description = ""
    if SKILL_FILE not in clean:
        errors.append({"field": f"files[{SKILL_FILE}]", "error": "a skill has a SKILL.md at its root"})
    else:
        meta, _body = parse_front_matter(clean[SKILL_FILE])
        if not meta:
            errors.append(
                {"field": "name", "error": "SKILL.md starts with front matter (--- name: … description: … ---)"}
            )
        name = meta.get("name", "").strip()
        description = meta.get("description", "").strip()
        if not name:
            errors.append({"field": "name", "error": "the front matter names the skill (name:)"})
        elif len(name) > LIMITS["name_max"] or not NAME_RE.fullmatch(name):
            errors.append(
                {
                    "field": "name",
                    "error": f"lower-case letters, digits and single hyphens, at most {LIMITS['name_max']}",
                }
            )
        elif name in RESERVED_NAMES:
            errors.append({"field": "name", "error": f"{name} is reserved; choose another name"})
        if not description:
            errors.append({"field": "description", "error": "the front matter says when to use it (description:)"})
        elif len(description) > LIMITS["description_max"]:
            errors.append({"field": "description", "error": f"at most {LIMITS['description_max']} characters"})
    if errors:
        raise SkillError(errors)
    return Skill(name=name, description=description, files=dict(sorted(clean.items())))


def files_from_zip(data: bytes) -> tuple[dict[str, str], list[str]]:
    """``(files, skipped)`` of a skill folder packed as a zip.

    ``SKILL.md`` may sit at the zip's root or in its one top-level folder (how a
    folder is usually zipped); paths are taken relative to it. Links, binary
    files and packaging noise are skipped and named in ``skipped``. A member
    that would land outside the folder, or a zip larger than a skill may be
    when unpacked, refuses the whole archive (:class:`SkillError`).
    """

    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001 - a damaged directory raises a dozen unrelated types
        raise SkillError([{"field": "file", "error": "not a zip archive"}]) from exc
    with archive:
        members = [m for m in archive.infolist() if not m.is_dir() and not _ZIP_NOISE.search(m.filename)]
        names = [m.filename for m in members]
        if SKILL_FILE in names:
            prefix = ""
        else:
            tops = {n.split("/", 1)[0] for n in names if "/" in n}
            candidates = [t for t in tops if f"{t}/{SKILL_FILE}" in names]
            if len(candidates) != 1:
                raise SkillError(
                    [{"field": "file", "error": "the zip holds no SKILL.md at its root or in one folder"}]
                )
            prefix = candidates[0] + "/"
        files: dict[str, str] = {}
        skipped: list[str] = []
        total = 0
        for member in members:
            name = member.filename
            if not name.startswith(prefix):
                skipped.append(name)
                continue
            path = name[len(prefix):]
            if name.startswith("/") or "\\" in name or ".." in path.split("/"):
                raise SkillError([{"field": "file", "error": f"{name} points outside the skill"}])
            if stat.S_ISLNK(member.external_attr >> 16):
                skipped.append(path)
                continue
            if member.file_size > LIMITS["file_bytes_max"]:
                raise SkillError([{"field": f"files[{path}]", "error": "too large for a skill file"}])
            total += member.file_size
            if total > LIMITS["total_bytes_max"]:
                raise SkillError([{"field": "file", "error": "the unpacked skill is too large"}])
            if member.flag_bits & 0x1:
                raise SkillError([{"field": "file", "error": "the zip is password-protected"}])
            try:
                with archive.open(member) as fh:
                    raw = fh.read(LIMITS["file_bytes_max"] + 1)
            except Exception as exc:  # noqa: BLE001 - every codec raises its own type
                raise SkillError(
                    [{"field": f"files[{path}]", "error": "cannot be unpacked; the zip is damaged"}]
                ) from exc
            if len(raw) > LIMITS["file_bytes_max"]:
                raise SkillError([{"field": f"files[{path}]", "error": "too large for a skill file"}])
            try:
                text = raw.decode("utf-8")
            except UnicodeDecodeError:
                skipped.append(path)
                continue
            if "\x00" in text:
                skipped.append(path)
                continue
            files[path] = text
    return files, sorted(skipped)


def zip_of(skill: Skill) -> bytes:
    """The skill as a zip of one folder named after it: the form :func:`files_from_zip` reads."""

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in skill.paths():
            info = zipfile.ZipInfo(f"{skill.name}/{path}", date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, skill.files[path])
    return out.getvalue()


def skills_brief(skills: Mapping[str, Skill]) -> str:
    """What a run's system prompt says about its skills: names and descriptions only."""

    if not skills:
        return ""
    lines = [
        "Skills: instructions and files for tasks like this one. Each line is a skill's "
        f"name and when it applies. Read one with {SKILL_READ_TOOL} (its SKILL.md first, "
        "then any file it points to) before you rely on it. A skill grants nothing: it "
        "never widens what your tools may do.",
    ]
    lines += [f"- {s.name}: {s.description}" for s in sorted(skills.values(), key=lambda s: s.name)]
    return "\n".join(lines)


# -- the store ------------------------------------------------------------------

_SCHEMA = """
CREATE TABLE IF NOT EXISTS skills (
    name        TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    files       TEXT NOT NULL,
    source      TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    created_by  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    updated_by  TEXT NOT NULL
);
"""

#: Where a skill came from: written in the editor, or imported from a zip.
SOURCES: tuple[str, ...] = ("own", "imported")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass(frozen=True)
class SkillRow:
    skill: Skill
    source: str
    created_at: str
    created_by: str
    updated_at: str
    updated_by: str

    def summary(self) -> dict[str, Any]:
        """The listing entry: everything but the files' content."""

        paths = self.skill.paths()
        return {
            "name": self.skill.name,
            "description": self.skill.description,
            "files": paths,
            "source": self.source,
            "content_hash": self.skill.content_hash,
            "created_at": self.created_at,
            "created_by": self.created_by,
            "updated_at": self.updated_at,
            "updated_by": self.updated_by,
        }

    def to_public(self) -> dict[str, Any]:
        return {**self.summary(), "content": dict(self.skill.files)}


class SkillStore:
    """Async SQLite store of skills, on the shared DB file with its own connection."""

    def __init__(self, db_path: str = DEFAULT_DB_PATH) -> None:
        self.db_path = db_path
        self._db: aiosqlite.Connection | None = None

    @writes
    async def connect(self) -> None:
        if self._db is not None:
            return
        self._db = await aiosqlite.connect(self.db_path)
        await _configure_connection(self._db)
        await self._db.executescript(_SCHEMA)
        await self._db.commit()

    async def close(self) -> None:
        if self._db is not None:
            await self._db.close()
            self._db = None

    @property
    def _conn(self) -> aiosqlite.Connection:
        if self._db is None:
            raise RuntimeError("SkillStore is not connected; call connect() first")
        return self._db

    @staticmethod
    def _row(row: aiosqlite.Row) -> SkillRow:
        files = json.loads(row["files"])
        skill = Skill(name=row["name"], description=row["description"], files=files)
        return SkillRow(
            skill=skill,
            source=row["source"],
            created_at=row["created_at"],
            created_by=row["created_by"],
            updated_at=row["updated_at"],
            updated_by=row["updated_by"],
        )

    async def list(self) -> list[SkillRow]:
        async with self._conn.execute("SELECT * FROM skills ORDER BY name") as cur:
            return [self._row(r) for r in await cur.fetchall()]

    async def get(self, name: str) -> SkillRow | None:
        async with self._conn.execute("SELECT * FROM skills WHERE name = ?", (name,)) as cur:
            row = await cur.fetchone()
        return self._row(row) if row is not None else None

    async def snapshot(self, names: Iterable[str]) -> dict[str, Skill]:
        """The named skills that exist, by name; a missing one is left out."""

        wanted = sorted(set(names))
        if not wanted:
            return {}
        marks = ",".join("?" for _ in wanted)
        async with self._conn.execute(
            f"SELECT * FROM skills WHERE name IN ({marks})", wanted
        ) as cur:
            return {r["name"]: self._row(r).skill for r in await cur.fetchall()}

    @writes
    async def save(
        self, skill: Skill, *, actor: str, source: str = "own", replaces: str | None = None
    ) -> SkillRow:
        """Create ``skill`` or overwrite it.

        ``replaces`` is the name the editor opened: saving under a different name
        renames the skill (refused with :class:`KeyError` if that name is taken).
        A new name that is already taken without ``replaces`` naming it is
        refused too, so an import never silently overwrites a skill.
        """

        if source not in SOURCES:
            raise ValueError(f"source is one of {', '.join(SOURCES)}")
        now = _now_iso()
        files = json.dumps(dict(sorted(skill.files.items())), sort_keys=True)
        async with write_lock():
            await _begin_immediate(self._conn)
            try:
                async with self._conn.execute(
                    "SELECT * FROM skills WHERE name = ?", (skill.name,)
                ) as cur:
                    existing = await cur.fetchone()
                if existing is not None and replaces != skill.name:
                    raise KeyError(f"a skill {skill.name} already exists")
                old = None
                if replaces is not None and replaces != skill.name:
                    async with self._conn.execute(
                        "SELECT * FROM skills WHERE name = ?", (replaces,)
                    ) as cur:
                        old = await cur.fetchone()
                    if old is None:
                        raise LookupError(f"no skill {replaces}")
                    await self._conn.execute("DELETE FROM skills WHERE name = ?", (replaces,))
                kept = existing or old
                created_at = kept["created_at"] if kept is not None else now
                created_by = kept["created_by"] if kept is not None else actor
                kept_source = kept["source"] if kept is not None else source
                await self._conn.execute(
                    "INSERT INTO skills (name, description, files, source, created_at, created_by, "
                    "updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET description=excluded.description, "
                    "files=excluded.files, updated_at=excluded.updated_at, updated_by=excluded.updated_by",
                    (skill.name, skill.description, files, kept_source, created_at, created_by, now, actor),
                )
                await self._conn.commit()
            except BaseException:
                await self._conn.rollback()
                raise
        saved = await self.get(skill.name)
        if saved is None:  # pragma: no cover - written just above
            raise RuntimeError(f"skill {skill.name} vanished after save")
        return saved

    @writes
    async def delete(self, name: str) -> bool:
        async with write_lock():
            cur = await self._conn.execute("DELETE FROM skills WHERE name = ?", (name,))
            await self._conn.commit()
            return (cur.rowcount or 0) > 0


# -- the tool -------------------------------------------------------------------


class SkillReader:
    """``skill_read``: a file of one of the run's skills, from the run's snapshot.

    The session carries ``skills`` (name → :class:`Skill`), frozen at run start.
    A skill the steward does not list, a path the skill does not have, or a
    session without a snapshot is a tool error the model sees, never a lookup
    elsewhere.
    """

    async def read(self, args: dict[str, Any], *, session: Any = None) -> dict[str, Any]:
        from ..tunnel import ToolError

        snapshot: Mapping[str, Skill] | None = getattr(session, "skills", None)
        name = args.get("name")
        path = args.get("path") or SKILL_FILE
        if not isinstance(name, str) or not isinstance(path, str):
            raise ToolError("invalid_args", "skill_read takes a skill name and an optional file path")
        if not snapshot or name not in snapshot:
            listed = ", ".join(sorted(snapshot or {})) or "none"
            raise ToolError("unknown_skill", f"no skill {name!r} in this run (its skills: {listed})")
        skill = snapshot[name]
        if path not in skill.files:
            raise ToolError("unknown_file", f"skill {name} has no file {path!r}; its files: {', '.join(skill.paths())}")
        out: dict[str, Any] = {"skill": name, "path": path, "content": skill.files[path]}
        if path == SKILL_FILE:
            out["files"] = skill.paths()
        return out

    def register(self, executor: Any) -> None:
        executor.register_server_tool(SKILL_READ_TOOL, self.read)
