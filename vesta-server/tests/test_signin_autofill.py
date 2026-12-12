"""The sign-in forms must read correctly to password managers.

Password managers (Bitwarden among them) label a field by the text of its
neighbouring siblings: the text *after* an input up to the next field or button
counts as its "right label". If the next field's ``<label>`` sits beside the
password input, the password field inherits words like "2FA code" and gets
classified as a one-time-code input, so it is never filled.

These tests rebuild the sibling walk on the rendered HTML: every field's
neighbouring text must be its own label and nothing else.
"""

from __future__ import annotations

from html.parser import HTMLParser

import pytest

from vesta_server import auth

_VOID = {"meta", "link", "input", "br", "img", "hr", "source", "path", "circle"}
# Tags a password manager treats as the start of a new section when it walks
# siblings to collect a field's label text.
_SECTION = {"input", "button", "select", "textarea", "form", "script", "iframe", "table"}
_FIELDS = {"input", "select", "textarea"}
# Keywords that make a password manager treat a field as a one-time-code input.
_OTP_WORDS = ("2fa", "totp", "otp", "one-time", "verification", "code")


class _Node:
    def __init__(self, tag: str | None, attrs: dict[str, str | None], parent: _Node | None):
        self.tag = tag  # None for a text node
        self.attrs = attrs
        self.parent = parent
        self.children: list[_Node] = []
        self.text = ""

    def text_content(self) -> str:
        if self.tag is None:
            return self.text
        return "".join(c.text_content() for c in self.children)

    def iter(self):
        yield self
        for c in self.children:
            yield from c.iter()

    def contains_field(self) -> bool:
        return any(n.tag in _FIELDS for n in self.iter())


class _Tree(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.root = _Node("#root", {}, None)
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        node = _Node(tag, dict(attrs), self.cur)
        self.cur.children.append(node)
        if tag not in _VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(_Node(tag, dict(attrs), self.cur))

    def handle_endtag(self, tag):
        node = self.cur
        while node is not self.root and node.tag != tag:
            node = node.parent
        if node is not self.root:
            self.cur = node.parent

    def handle_data(self, data):
        t = _Node(None, {}, self.cur)
        t.text = data
        self.cur.children.append(t)


def _neighbour_text(field: _Node) -> tuple[str, str]:
    """Text a password manager reads before and after ``field`` among its siblings."""

    siblings = field.parent.children
    i = siblings.index(field)

    def walk(nodes):
        out = []
        for n in nodes:
            if n.tag in _SECTION or (n.tag is not None and n.contains_field()):
                break
            out.append(n.text_content())
        return " ".join(" ".join(out).split())

    left = walk(reversed(siblings[:i]))
    right = walk(siblings[i + 1 :])
    return left, right


def _visible_fields(html: str) -> tuple[_Node, list[_Node]]:
    tree = _Tree()
    tree.feed(html)
    form = next(n for n in tree.root.iter() if n.tag == "form")
    fields = [
        n for n in form.iter() if n.tag == "input" and n.attrs.get("type") != "hidden"
    ]
    return form, fields


def _labels(form: _Node) -> dict[str, str]:
    return {
        n.attrs["for"]: " ".join(n.text_content().split())
        for n in form.iter()
        if n.tag == "label" and n.attrs.get("for")
    }


def _render_login() -> str:
    return auth._login_page(msg='<p class="err">Invalid credentials.</p>', next_val="/authorize?x=1")


def _render_setup() -> str:
    return auth._SETUP_HTML.format(msg="")


@pytest.mark.parametrize("render", [_render_login, _render_setup], ids=["login", "setup"])
def test_each_field_reads_only_its_own_label(render):
    form, fields = _visible_fields(render())
    labels = _labels(form)
    assert fields, "the form renders no input fields"
    for field in fields:
        own = labels[field.attrs["id"]]
        left, right = _neighbour_text(field)
        assert left == own, f"{field.attrs['id']}: text before the field is {left!r}"
        assert right == "", f"{field.attrs['id']}: text after the field is {right!r}"


def test_login_password_field_carries_no_one_time_code_words():
    form, fields = _visible_fields(_render_login())
    password = next(f for f in fields if f.attrs.get("type") == "password")
    assert password.attrs.get("autocomplete") == "current-password"
    left, right = _neighbour_text(password)
    beside = f"{left} {right}".lower()
    assert not any(w in beside for w in _OTP_WORDS), beside


def test_login_form_is_one_real_form_with_the_three_fields():
    form, fields = _visible_fields(_render_login())
    assert form.attrs.get("method") == "post"
    by_id = {f.attrs["id"]: f.attrs for f in fields}
    assert by_id["username"]["autocomplete"] == "username"
    assert by_id["password"]["type"] == "password"
    assert by_id["totp"]["autocomplete"] == "one-time-code"
    assert any(n.tag == "button" and n.attrs.get("type") == "submit" for n in form.iter())
