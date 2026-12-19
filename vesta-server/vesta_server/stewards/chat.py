"""A conversation in Ask vesta acting as a steward.

A person may pick a steward in the Ask vesta drawer. The conversation then
works the way that steward does: its instructions join Ask vesta's, it holds
the steward's tools and skills alone, it asks the steward's model, and the
steward's own switches decide what happens to a change:

* a steward that may make changes (its mode is ``act``) runs a change within
  its limits without asking: a ``standard_change`` always, a ``normal_change``
  when its ``needs_permission`` safeguard is off;
* every other change waits for the person's confirmation, as in Ask vesta;
* a call outside the steward's tools or its constraints is refused, and with
  ``own_pc_only`` on a call may not leave the machine the conversation is on.

What the person may do still bounds it: every forwarded call goes through the
same executor as Ask vesta's, which applies the person's role and host scope
and records the call under the person's name. The maintenance window
(``window_only``) bounds background runs only; a conversation has a person in it.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ..chat import FleetPolicy
from ..tool_classes import NORMAL_CHANGE, READ_ONLY, classify
from ..toolloop import Allow, Deny, GateDecision, Hold, build_tool_schemas
from .policy import constraint_violation
from .skills import skills_brief
from .spec import SKILL_READ_TOOL, StewardSpec

__all__ = ["CHAT_TOOLS_ALWAYS", "StewardChatPolicy", "chat_tools"]

#: Offered in every conversation acting as a steward: picking the machine to work on.
CHAT_TOOLS_ALWAYS: frozenset[str] = frozenset({"select_agent"})


def chat_tools(spec: StewardSpec) -> frozenset[str]:
    """The tools a conversation acting as ``spec`` holds: its own, without its verdict."""

    return (spec.tools - {spec.verdict_tool}) | CHAT_TOOLS_ALWAYS


class StewardChatPolicy(FleetPolicy):
    """Ask vesta's gate, narrowed and shaped by one steward (module docstring)."""

    def __init__(
        self,
        spec: StewardSpec,
        *,
        acts: bool,
        skills: Mapping[str, Any],
        registry: Any = None,
    ) -> None:
        super().__init__(registry=registry)
        self.spec = spec
        self.acts = acts
        self.skills = dict(skills)
        self._tools = chat_tools(spec)
        schemas = [dict(t) for t in build_tool_schemas(self._tools)]
        if schemas:
            schemas[-1] = {**schemas[-1], "cache_control": {"type": "ephemeral"}}
        self._schemas = schemas

    def system_blocks(self, session: Any) -> list[dict[str, Any]]:
        if self.acts:
            changes = (
                "This steward may make changes: a change within its limits runs without "
                "asking the person first. Say what you are about to change before you call it."
            )
        else:
            changes = (
                "This steward only reports what it would do: every change waits for the "
                "person's confirmation."
            )
        text = (
            f'In this conversation you act as the steward "{self.spec.title}". Its '
            "instructions follow; they describe the work, never permission beyond the tools "
            f"you hold.\n\n{self.spec.prompt}\n\n{changes}"
        )
        brief = skills_brief(self.skills)
        if brief:
            text += "\n\n" + brief
        return super().system_blocks(session) + [{"type": "text", "text": text}]

    def tool_schemas(self) -> list[dict[str, Any]]:
        return self._schemas

    async def gate(
        self, session: Any, tool: str, args: dict[str, Any], agent_id: str | None
    ) -> GateDecision:
        if tool not in self._tools:
            return Deny("not_steward_tool", f"{tool} is not one of {self.spec.title}'s tools")
        if tool == SKILL_READ_TOOL or tool in CHAT_TOOLS_ALWAYS:
            return Allow()
        if (
            self.spec.guarded("own_pc_only")
            and session.agent_id
            and agent_id is not None
            and agent_id != session.agent_id
        ):
            return Deny(
                "scope",
                f"{self.spec.title} works on one PC per conversation: {session.agent_id}",
            )
        tier = classify(tool)
        if tier == READ_ONLY:
            return Allow()
        why = constraint_violation(self.spec, tool, args)
        if why is not None:
            return Deny("constraint", why)
        if self.acts and (tier != NORMAL_CHANGE or not self.spec.guarded("needs_permission")):
            return Allow()
        return Hold("operator_approval")
