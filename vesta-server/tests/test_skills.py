"""Skills: the SKILL.md bundle, its zip form, the store, ``skill_read`` and how a steward lists one.

The seams pinned here: ``spec.SKILL_NAME_RE`` / ``spec.SKILL_READ_TOOL`` against
their sources, the tool's tier and its absence from every surface but a
steward run, the builder's data form round-tripping a steward with skills, and
a skill's content moving the effective hash of every steward that lists it,
through the real composition root.
"""

from __future__ import annotations

import base64
import io
import zipfile
from types import SimpleNamespace
from typing import Any

import pytest
from starlette.testclient import TestClient

from vesta_server import ticket_assistant, toolloop
from vesta_server.stewards import skills as sk
from vesta_server.stewards import spec as spec_mod
from vesta_server.stewards.builder import BUILDER_TOOLS, build_from_data, spec_to_data
from vesta_server.stewards.policy import StewardPolicy, StewardSession
from vesta_server.tool_classes import READ_ONLY, TOOL_CLASSES
from vesta_server.tunnel import ToolError

from test_steward_builder import ID, _data, _fields, _Registry
from test_stewards_api import BROWSER, LEGACY_TOKEN, _app_with_operator, _h, _login

SKILL_MD = """---
name: printer-spooler
description: >
  Diagnose and repair the print spooler.
  Use when printing fails.
license: MIT
---

# Printer spooler

1. Check the Spooler service.
"""


def _files(**extra: str) -> dict[str, str]:
    return {"SKILL.md": SKILL_MD, **extra}


def _zip(entries: dict[str, str | bytes], *, link: str | None = None) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, content in entries.items():
            z.writestr(name, content)
        if link is not None:
            info = zipfile.ZipInfo(link)
            info.external_attr = 0o120777 << 16
            z.writestr(info, "/etc/passwd")
    return out.getvalue()


# -- the bundle -------------------------------------------------------------------


def test_front_matter_is_read_as_skills_write_it() -> None:
    meta, body = sk.parse_front_matter(SKILL_MD)
    assert meta["name"] == "printer-spooler"
    assert meta["description"] == "Diagnose and repair the print spooler. Use when printing fails."
    assert meta["license"] == "MIT"
    assert body.startswith("# Printer spooler")
    quoted, _ = sk.parse_front_matter('---\nname: "a-b"\ndescription: \'it''s fine\'\n---\nx')
    assert quoted == {"name": "a-b", "description": "its fine"}
    assert sk.parse_front_matter("no front matter") == ({}, "no front matter")


def test_a_bundle_needs_a_named_described_skill_md_and_safe_paths() -> None:
    skill = sk.bundle_from_files(_files(**{"scripts/fix.ps1": "Restart-Service Spooler"}))
    assert skill.name == "printer-spooler" and skill.paths() == ["SKILL.md", "scripts/fix.ps1"]
    assert "Diagnose" in skill.description and skill.body.startswith("# Printer")

    def fields(files: Any) -> set[str]:
        with pytest.raises(sk.SkillError) as caught:
            sk.bundle_from_files(files)
        return {e["field"] for e in caught.value.errors}

    assert "files[SKILL.md]" in fields({"README.md": "x"})
    assert "name" in fields({"SKILL.md": "---\ndescription: d\n---\n"})
    assert "name" in fields({"SKILL.md": "---\nname: Not_Valid\ndescription: d\n---\n"})
    assert "name" in fields({"SKILL.md": "---\nname: new\ndescription: d\n---\n"})
    assert "description" in fields({"SKILL.md": "---\nname: ok\n---\n"})
    assert "files[../escape.md]" in fields(_files(**{"../escape.md": "x"}))
    assert "files[a//b]" in fields(_files(**{"a//b": "x"}))
    assert "files[/abs]" in fields(_files(**{"/abs": "x"}))
    assert "files[big.md]" in fields(_files(**{"big.md": "x" * (sk.LIMITS["file_bytes_max"] + 1)}))
    assert "files[skill.md]" in fields(_files(**{"skill.md": "x"}))


def test_the_content_hash_moves_with_any_file() -> None:
    a = sk.bundle_from_files(_files())
    b = sk.bundle_from_files(_files(**{"ref.md": "more"}))
    assert a.content_hash == sk.bundle_from_files(_files()).content_hash
    assert a.content_hash != b.content_hash


def test_a_zip_round_trips_and_a_claude_folder_imports() -> None:
    skill = sk.bundle_from_files(_files(**{"reference/ids.md": "372: driver crash"}))
    files, skipped = sk.files_from_zip(sk.zip_of(skill))
    assert skipped == [] and sk.bundle_from_files(files) == skill
    # A folder zipped with packaging noise, a binary and a link inside.
    data = _zip(
        {
            "printer-spooler/SKILL.md": SKILL_MD,
            "printer-spooler/assets/logo.png": b"\x89PNG\x00\x01",
            "__MACOSX/printer-spooler/._SKILL.md": b"\x00",
        },
        link="printer-spooler/link",
    )
    files, skipped = sk.files_from_zip(data)
    assert list(files) == ["SKILL.md"] and skipped == ["assets/logo.png", "link"]


def test_a_zip_that_escapes_or_has_no_skill_is_refused() -> None:
    with pytest.raises(sk.SkillError):
        sk.files_from_zip(_zip({"SKILL.md": SKILL_MD, "../evil.md": "x"}))
    with pytest.raises(sk.SkillError):
        sk.files_from_zip(_zip({"a/SKILL.md": SKILL_MD, "b/SKILL.md": SKILL_MD}))
    with pytest.raises(sk.SkillError):
        sk.files_from_zip(b"not a zip")


def test_a_zip_that_cannot_be_unpacked_is_refused() -> None:
    good = _zip({"SKILL.md": SKILL_MD})
    central = good.rindex(b"PK\x01\x02")
    # (offset of the byte in the member's directory entry, its new value)
    for offset, value, reason in (
        (8, 0x01, "password-protected"),  # encrypted
        (10, 99, "damaged"),  # an unknown compression method
        (16, good[central + 16] ^ 0xFF, "damaged"),  # a wrong checksum
    ):
        data = bytearray(good)
        data[central + offset] = value
        with pytest.raises(sk.SkillError, match=reason):
            sk.files_from_zip(bytes(data))
    # A directory entry whose UTF-8 file name is not UTF-8.
    data = bytearray(good)
    data[central + 9] |= 0x08
    data[central + 46] = 0xFF
    with pytest.raises(sk.SkillError, match="not a zip archive"):
        sk.files_from_zip(bytes(data))


# -- the seams ---------------------------------------------------------------------


def test_the_spec_literals_match_their_sources() -> None:
    assert spec_mod.SKILL_NAME_RE.pattern == sk.NAME_RE.pattern
    assert spec_mod.SKILL_READ_TOOL == toolloop.SKILL_READ_TOOL == sk.SKILL_READ_TOOL


def test_skill_read_is_read_only_and_reaches_only_a_steward_run() -> None:
    assert TOOL_CLASSES[sk.SKILL_READ_TOOL] == READ_ONLY
    assert sk.SKILL_READ_TOOL in toolloop.SURFACE_ONLY_TOOLS
    assert sk.SKILL_READ_TOOL in ticket_assistant.EXCLUDED_TOOLS
    assert sk.SKILL_READ_TOOL not in ticket_assistant.TRIAGE_TOOLS
    # Not picked like a tool: it comes with the skills a steward lists.
    assert sk.SKILL_READ_TOOL not in BUILDER_TOOLS


# -- a steward that lists skills --------------------------------------------------


def test_a_built_steward_lists_skills_and_gets_the_tool_with_them() -> None:
    spec = build_from_data(_data(skills=["printer-spooler"]), _Registry("disk_pressure"))
    assert spec.skills == ("printer-spooler",) and sk.SKILL_READ_TOOL in spec.tools
    data = spec_to_data(spec)
    assert data["skills"] == ["printer-spooler"] and sk.SKILL_READ_TOOL not in data["tools"]
    again = build_from_data(data, _Registry("disk_pressure"))
    assert again.spec_hash == spec.spec_hash
    plain = build_from_data(_data(), _Registry("disk_pressure"))
    assert sk.SKILL_READ_TOOL not in plain.tools and plain.skills == ()
    assert "skills[0]" in _fields(_data(skills=["Bad Name"]))
    assert any(f.startswith("tools") for f in _fields(_data(tools=["winget_list", sk.SKILL_READ_TOOL])))


def test_a_spec_without_skills_keeps_its_hash_and_one_with_them_hashes_their_content() -> None:
    spec = build_from_data(_data(), _Registry("disk_pressure"))
    params: dict[str, Any] = {}
    assert spec_mod.effective_hash(spec, params) == spec_mod.effective_hash(spec, params, None, {"x": "y"})
    listed = build_from_data(_data(skills=["printer-spooler"]), _Registry("disk_pressure"))
    one = spec_mod.effective_hash(listed, params, None, {"printer-spooler": "a"})
    two = spec_mod.effective_hash(listed, params, None, {"printer-spooler": "b"})
    gone = spec_mod.effective_hash(listed, params, None, {})
    assert len({one, two, gone}) == 3


async def test_skill_read_answers_from_the_run_snapshot_only() -> None:
    skill = sk.bundle_from_files(_files(**{"ref.md": "372"}))
    session = SimpleNamespace(skills={skill.name: skill})
    reader = sk.SkillReader()
    first = await reader.read({"name": skill.name}, session=session)
    assert first["content"] == SKILL_MD and first["files"] == ["SKILL.md", "ref.md"]
    assert (await reader.read({"name": skill.name, "path": "ref.md"}, session=session))["content"] == "372"
    with pytest.raises(ToolError):
        await reader.read({"name": skill.name, "path": "nope.md"}, session=session)
    with pytest.raises(ToolError):
        await reader.read({"name": "other"}, session=session)
    with pytest.raises(ToolError):
        await reader.read({"name": skill.name}, session=SimpleNamespace())


def test_the_system_prompt_names_the_skills_and_nothing_of_their_content() -> None:
    skill = sk.bundle_from_files(_files())
    spec = build_from_data(_data(skills=[skill.name]), _Registry("disk_pressure"))
    session = StewardSession(id="r1", spec=spec, mode="shadow", agent_id="pc-01", skills={skill.name: skill})
    text = "\n".join(b["text"] for b in StewardPolicy(session).system_blocks(session))
    assert f"- {skill.name}: {skill.description}" in text
    assert "# Printer spooler" not in text
    bare = StewardSession(id="r2", spec=spec, mode="shadow", agent_id="pc-01")
    assert "Skills:" not in "\n".join(b["text"] for b in StewardPolicy(bare).system_blocks(bare))


# -- through the composition root -----------------------------------------------------


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in ("VESTA_TRIAGE_ENABLED", "VESTA_TRIAGE_RESOLVE", "VESTA_STEWARDS_ENABLED"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.setenv("VESTA_OPERATOR_TOKEN", LEGACY_TOKEN)


def test_an_operator_at_a_browser_creates_imports_edits_and_deletes_skills(tmp_path) -> None:
    app, pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        _login(c, "op")
        made = c.post("/api/skills", json={"files": _files()}, headers=BROWSER)
        assert made.status_code == 201, made.text
        assert made.json()["name"] == "printer-spooler" and made.json()["source"] == "own"
        assert c.post("/api/skills", json={"files": _files()}, headers=BROWSER).status_code == 409
        bad = c.post("/api/skills", json={"files": {"x.md": "x"}}, headers=BROWSER)
        assert bad.status_code == 400 and "files[SKILL.md]" in {e["field"] for e in bad.json()["errors"]}

        listed = c.get("/api/skills", headers=BROWSER).json()
        assert [s["name"] for s in listed["skills"]] == ["printer-spooler"]
        assert "content" not in listed["skills"][0] and listed["limits"]["files_max"] == 64

        edited = c.put(
            "/api/skills/printer-spooler", json={"files": _files(**{"ref.md": "more"})}, headers=BROWSER
        )
        assert edited.status_code == 200 and edited.json()["files"] == ["SKILL.md", "ref.md"]
        got = c.get("/api/skills/printer-spooler", headers=BROWSER).json()
        assert got["content"]["ref.md"] == "more" and got["used_by"] == []

        zipped = c.get("/api/skills/printer-spooler/zip", headers=BROWSER)
        assert zipped.status_code == 200 and zipped.headers["content-type"] == "application/zip"
        payload = {"zip": base64.b64encode(zipped.content).decode()}
        assert c.post("/api/skills/import", json=payload, headers=BROWSER).status_code == 409
        over = c.post("/api/skills/import", json={**payload, "overwrite": True}, headers=BROWSER)
        assert over.status_code == 201 and over.json()["skipped"] == []

        assert c.delete("/api/skills/printer-spooler", headers=BROWSER).status_code == 200
        assert c.get("/api/skills/printer-spooler", headers=BROWSER).status_code == 404
        # Reading is any operator's; a household user reaches none of it.
        assert c.get("/api/skills", headers=_h(pats["op"])).status_code == 200
        assert c.get("/api/skills", headers=_h(pats["kid"])).status_code == 403


def test_a_token_cannot_write_skills(tmp_path) -> None:
    app, pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        r = c.post("/api/skills", json={"files": _files()}, headers=_h(pats["op"]))
        assert r.status_code == 403


def test_a_skill_edit_moves_the_hash_of_every_steward_listing_it(tmp_path) -> None:
    app, _pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        _login(c)
        missing = c.post("/api/stewards/custom", json={"spec": _data(skills=["printer-spooler"])}, headers=BROWSER)
        assert missing.status_code == 400
        assert {e["field"] for e in missing.json()["errors"]} == {"skills[0]"}
        assert c.post("/api/skills", json={"files": _files()}, headers=BROWSER).status_code == 201
        made = c.post("/api/stewards/custom", json={"spec": _data(skills=["printer-spooler"])}, headers=BROWSER)
        assert made.status_code == 201, made.text
        before = made.json()["effective_hash"]
        assert c.get("/api/skills/printer-spooler", headers=BROWSER).json()["used_by"] == [ID]

        edited = c.put(
            "/api/skills/printer-spooler", json={"files": _files(**{"ref.md": "x"})}, headers=BROWSER
        )
        assert edited.json()["affected"] == [ID]
        after = c.portal.call(app.state.stewards.live_hash, ID)
        assert after != before
        # Deleting it leaves the steward valid, with the skill missing from its hash.
        assert c.delete("/api/skills/printer-spooler", headers=BROWSER).json()["affected"] == [ID]
        assert c.portal.call(app.state.stewards.live_hash, ID) not in (before, after)
