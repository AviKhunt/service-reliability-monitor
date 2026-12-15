"""A bad targets file must stop the service at startup, not at 3 a.m."""

from __future__ import annotations

import pytest

from srm.config import load_targets


def write(tmp_path, text: str):
    path = tmp_path / "targets.yaml"
    path.write_text(text)
    return path


def test_defaults_are_filled_in(tmp_path):
    (target,) = load_targets(
        write(tmp_path, "targets: [{name: api, label: API, url: 'http://api/health'}]")
    )
    assert (target.expect_status, target.interval_seconds, target.slo_percent) == (200, 30, 99.5)


@pytest.mark.parametrize(
    ("text", "complaint"),
    [
        ("", "valid dictionary"),
        ("targets: []", "at least 1 item"),
        ("targets: [{name: api, label: API, url: 'ftp://api'}]", "URL scheme"),
        ("targets: [{name: 'Bad Name', label: API, url: 'http://api'}]", "pattern"),
        ("targets: [{name: api, label: API, url: 'http://api', slo_percent: 100}]", "less than"),
        ("targets: [{name: api, label: API, url: 'http://api', intervall: 5}]", "Extra inputs"),
        (
            "targets: [{name: a, label: A, url: 'http://a'}, {name: a, label: B, url: 'http://b'}]",
            "repeated: a",
        ),
    ],
)
def test_mistakes_are_rejected(tmp_path, text, complaint):
    with pytest.raises(ValueError, match=complaint):
        load_targets(write(tmp_path, text))
