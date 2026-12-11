"""Local document storage for the Firestore operations used by the game."""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from dataclasses import dataclass, replace
from datetime import date
import json
from pathlib import Path
import sqlite3
from threading import local


def _encode(value):
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"Unsupported document value: {type(value).__name__}")


class SqliteFirestoreClient:
    """Keep nested synchronous router calls on a single transaction connection."""

    def __init__(self, path):
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self._current = local()
        with self.connection() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    collection_name TEXT NOT NULL,
                    doc_id TEXT NOT NULL,
                    payload TEXT NOT NULL CHECK(json_valid(payload)),
                    PRIMARY KEY (collection_name, doc_id)
                )
            """)
            conn.execute("""CREATE INDEX IF NOT EXISTS documents_by_user
                ON documents(collection_name, json_extract(payload, '$.user_uid'))""")

    @contextmanager
    def connection(self, *, write=False):
        active = getattr(self._current, "conn", None)
        if active is not None:
            yield active
            return
        conn = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        try:
            if write:
                # Lock before the first read so concurrent claims see fresh state.
                conn.execute("BEGIN IMMEDIATE")
                self._current.conn = conn
            yield conn
            if write:
                conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            self._current.conn = None
            conn.close()

    def atomic(self, operation):
        with self.connection(write=True):
            return operation()

    def collection(self, name):
        return Collection(self, name)


@dataclass(frozen=True)
class Snapshot:
    id: str
    data: dict | None

    @property
    def exists(self):
        return self.data is not None

    def to_dict(self):
        return deepcopy(self.data)


@dataclass(frozen=True)
class Document:
    db: SqliteFirestoreClient
    name: str
    id: str

    def get(self):
        with self.db.connection() as conn:
            row = conn.execute("SELECT payload FROM documents WHERE collection_name=? AND doc_id=?",
                               (self.name, self.id)).fetchone()
        return Snapshot(self.id, json.loads(row[0]) if row else None)

    def set(self, data, merge=False):
        with self.db.connection(write=True) as conn:
            if merge:
                data = {**(self.get().data or {}), **data}
            conn.execute("""INSERT INTO documents VALUES (?, ?, ?)
                         ON CONFLICT(collection_name, doc_id) DO UPDATE SET payload=excluded.payload""",
                         (self.name, self.id, json.dumps(data, default=_encode, allow_nan=False)))

    def update(self, data):
        self.set(data, merge=True)

    def delete(self):
        with self.db.connection(write=True) as conn:
            conn.execute("DELETE FROM documents WHERE collection_name=? AND doc_id=?", (self.name, self.id))


@dataclass(frozen=True)
class Collection:
    db: SqliteFirestoreClient
    name: str
    filters: tuple = ()
    ordering: tuple | None = None
    count: int | None = None

    def document(self, doc_id):
        return Document(self.db, self.name, doc_id)

    def where(self, field, op, value):
        if op not in ("==", "in"):
            raise ValueError(f"Unsupported filter {op}")
        return replace(self, filters=(*self.filters, (field, op, value)))

    def order_by(self, field, direction="ASCENDING"):
        return replace(self, ordering=(field, direction.upper() == "DESCENDING"))

    def limit(self, count):
        if count < 0:
            raise ValueError("Negative query limit")
        return replace(self, count=count)

    def stream(self):
        query = "SELECT doc_id, payload FROM documents WHERE collection_name=?"
        args = [self.name]
        for field, op, value in self.filters:
            # The progression queries use this expression index.
            if field == "user_uid" and op == "==":
                query += " AND json_extract(payload, '$.user_uid') IS ?"
                args.append(value)
        with self.db.connection() as conn:
            rows = conn.execute(query + " ORDER BY rowid", args).fetchall()
        docs = []
        for key, payload in rows:
            data = json.loads(payload)
            if all(data.get(field) == value if op == "==" else data.get(field) in value
                   for field, op, value in self.filters):
                docs.append(Snapshot(key, data))
        if self.ordering:
            field, reverse = self.ordering
            docs.sort(key=lambda doc: doc.data.get(field, 0), reverse=reverse)
        yield from docs[:self.count]
