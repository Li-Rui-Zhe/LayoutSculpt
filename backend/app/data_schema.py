"""Persisted formats have an explicit version independent of app releases."""

import json
import sqlite3
from contextlib import closing

from .public_errors import diagnostic

SCHEMA_VERSION = 1


class IncompatibleData(ValueError):
    def __init__(self, code="projectIncompatible"):
        self.code = code
        super().__init__(diagnostic(code))


def require_version(document, code="projectIncompatible"):
    version = document.get("schema_version") if isinstance(document, dict) else None
    if type(version) is not int or version != SCHEMA_VERSION:
        raise IncompatibleData(code)


def load_project(raw):
    document = json.loads(raw)
    require_version(document)
    return document


def read_project(path):
    return load_project(path.read_bytes())


def read_seed(path):
    seed = read_project(path)
    del seed["schema_version"]
    return seed


def check_database(path, *, snapshot=False):
    """Never initialize or upgrade an existing database during inspection."""
    if not path.exists() or not path.stat().st_size:
        if snapshot:
            raise IncompatibleData("backupIncompatible")
        return
    # Only standalone, immutable SQLite backups can ignore the WAL. A normal
    # read-only connection can still create sidecars and invalidate the manifest.
    uri = path.resolve().as_uri() + "?mode=ro"
    if snapshot:
        uri += "&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if (
            not snapshot
            and version == 0
            and not db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()
        ):
            return
        if version != SCHEMA_VERSION:
            raise IncompatibleData("databaseIncompatible")
