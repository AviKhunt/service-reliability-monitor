"""The services to check, read from a YAML file and validated at startup."""

from __future__ import annotations

from collections import Counter
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

PUBLIC_TARGETS = Path(__file__).resolve().parent.parent / "config" / "targets.yaml"


class Target(BaseModel):
    """One service to check."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,39}$")  # becomes a Prometheus label
    label: str = Field(min_length=1, max_length=60)
    url: HttpUrl
    expect_status: int = Field(default=200, ge=100, le=599)
    expect_text: str | None = None
    interval_seconds: float = Field(default=30, ge=1)
    timeout_seconds: float = Field(default=5, gt=0, le=30)
    slow_ms: float = Field(default=1000, gt=0)
    slo_percent: float = Field(default=99.5, gt=50, lt=100)


class _TargetsFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targets: tuple[Target, ...] = Field(min_length=1)

    @field_validator("targets")
    @classmethod
    def names_are_unique(cls, targets: tuple[Target, ...]) -> tuple[Target, ...]:
        repeated = [name for name, n in Counter(t.name for t in targets).items() if n > 1]
        if repeated:
            raise ValueError(f"target names must be unique, repeated: {', '.join(repeated)}")
        return targets


def load_targets(path: str | Path) -> tuple[Target, ...]:
    """Read the targets file. Raises ValueError when it is not valid."""
    content = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    return _TargetsFile.model_validate(content).targets
