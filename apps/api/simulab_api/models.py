"""Request/response models.

A simulation travels as data: the `spec` is the compiled IR that the browser's
engine can run directly. The server never executes it, and never executes the
`source` either -- source is stored purely so a fork can be edited.

That asymmetry is the whole security posture. Validation here is therefore
about *shape and size*, not about safety of the rules themselves.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

MAX_SOURCE_CHARS = 64 * 1024
MAX_RULES = 200
MAX_CAPACITY = 4_000_000
MAX_SETUP_OPS = 500


class Spec(BaseModel):
    """The compiled simulation. Mirrors `CustomSpec` in the engine."""

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    program: dict[str, Any]
    setup: list[dict[str, Any]]
    render: dict[str, Any]

    @field_validator("program")
    @classmethod
    def _program_shape(cls, v: dict[str, Any]) -> dict[str, Any]:
        for key in ("schema", "capacity", "topology", "rules", "meta"):
            if key not in v:
                raise ValueError(f"program is missing '{key}'")

        rules = v["rules"]
        if not isinstance(rules, list) or not rules:
            raise ValueError("program.rules must be a non-empty list")
        if len(rules) > MAX_RULES:
            raise ValueError(f"too many rules ({len(rules)} > {MAX_RULES})")

        capacity = v["capacity"]
        if not isinstance(capacity, int) or capacity <= 0 or capacity > MAX_CAPACITY:
            raise ValueError(f"capacity must be in 1..{MAX_CAPACITY}")

        meta = v["meta"]
        if not isinstance(meta, dict) or meta.get("scheduler") not in ("tick", "event"):
            raise ValueError("program.meta.scheduler must be 'tick' or 'event'")
        return v

    @field_validator("setup")
    @classmethod
    def _setup_size(cls, v: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(v) > MAX_SETUP_OPS:
            raise ValueError(f"too many setup ops ({len(v)} > {MAX_SETUP_OPS})")
        return v

    @field_validator("render")
    @classmethod
    def _render_kind(cls, v: dict[str, Any]) -> dict[str, Any]:
        if v.get("kind") not in ("grid", "agents", "graph", "gantt"):
            raise ValueError("render.kind must be grid|agents|graph|gantt")
        return v


class SimCreate(BaseModel):
    spec: Spec
    source: str = Field(max_length=MAX_SOURCE_CHARS)


class SimUpdate(BaseModel):
    spec: Spec
    source: str = Field(max_length=MAX_SOURCE_CHARS)


class SimSummary(BaseModel):
    """Gallery listing: enough to render a card, without shipping the whole IR."""

    id: str
    name: str
    description: str
    scheduler: Literal["tick", "event"]
    topology: str
    rule_count: int
    entity_count: int
    forked_from: str | None
    forks: int
    created_at: str
    updated_at: str
    mine: bool = False


class Sim(SimSummary):
    spec: Spec
    source: str
