"""The page and its files, at an address that changes with their content.

Browsers keep files for a while without asking. A page that combines an old script with a new
one can break completely. So every version of the page loads its files from a folder of its own,
and browsers may keep those forever.
"""

from __future__ import annotations

import hashlib
from os import PathLike, stat_result
from pathlib import Path

from fastapi.staticfiles import StaticFiles
from starlette.responses import Response
from starlette.types import Scope

STATIC = Path(__file__).parent / "static"
FOREVER = "public, max-age=31536000, s-maxage=31536000, immutable"


def fingerprint(folder: Path) -> str:
    digest = hashlib.sha256()
    for file in sorted(path for path in folder.rglob("*") if path.is_file()):
        digest.update(file.relative_to(folder).as_posix().encode())
        digest.update(file.read_bytes())
    return digest.hexdigest()[:12]


class VersionedFiles(StaticFiles):
    """Serves a folder under /<fingerprint>/."""

    def __init__(self, folder: Path) -> None:
        super().__init__(directory=folder)
        self.version = fingerprint(folder)

    def page(self) -> str:
        """index.html with links to the files of this version."""
        text = (Path(self.directory) / "index.html").read_text(encoding="utf-8")
        return text.replace('"/static/', f'"/static/{self.version}/')

    def file_response(
        self,
        full_path: PathLike | str,
        stat_result: stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        # During a rollout a replica can be asked for files of the other version. It answers
        # with its own, but nobody may keep that answer.
        current = scope["path_params"]["version"] == self.version
        response.headers["Cache-Control"] = FOREVER if current else "no-store"
        return response
