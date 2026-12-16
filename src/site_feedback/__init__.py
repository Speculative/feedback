"""Page, element, and selected-text feedback for FastAPI with SQLite."""

import json
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

Message = Annotated[str, Field(min_length=1, max_length=20000, pattern=r"\S")]
Status = Literal["open", "closed", "archived"]


class ElementTarget(BaseModel):
    name: str = Field(max_length=240)
    selector: str = Field(min_length=1, max_length=2000)
    quote: str | None = Field(
        default=None, max_length=20000, exclude_if=lambda value: value is None
    )


class Submission(BaseModel):
    id: UUID
    page: str = Field(pattern=r"^/([^/\\\s][^\\]*)?$", max_length=20000)
    title: str = Field(max_length=500)
    element: ElementTarget | None = None
    text: Message


class Reply(BaseModel):
    text: Message


class ThreadUpdate(BaseModel):
    status: Status | None = None
    read_through: int | None = Field(default=None, ge=1, le=2**53 - 1)


@contextmanager
def sqlite_connection(path: Path) -> Iterator[sqlite3.Connection]:
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize_reply_tables(connection: sqlite3.Connection) -> None:
    connection.execute("""CREATE TABLE IF NOT EXISTS feedback_thread_closures (
        thread_id TEXT PRIMARY KEY, closed_at TEXT NOT NULL)""")
    connection.execute("""CREATE TABLE IF NOT EXISTS site_feedback_replies (
        id INTEGER PRIMARY KEY, thread_id TEXT NOT NULL, actor TEXT NOT NULL,
        text TEXT NOT NULL, created TEXT NOT NULL)""")
    connection.execute("""CREATE INDEX IF NOT EXISTS site_feedback_thread_replies
        ON site_feedback_replies(thread_id, id)""")


def visible_feedback_sql(thread_id: str, created: str, status: str, resolved: str = "NULL") -> str:
    """Only hide inactive closed threads from the browser. SQL inputs are column expressions."""
    return f"""(({status}) NOT IN ('closed', 'archived') OR COALESCE(
        NULLIF(MAX(
            COALESCE(julianday({created}), 0),
            COALESCE(julianday({resolved}), 0),
            COALESCE((SELECT MAX(julianday(created)) FROM site_feedback_replies
                WHERE thread_id={thread_id}), 0),
            COALESCE((SELECT julianday(closed_at) FROM feedback_thread_closures
                WHERE thread_id={thread_id}), 0)
        ), 0) >= julianday('now', '-2 days'), 1))"""


def record_closure(connection, thread_id: str, status: Status | None, previous: Status) -> None:
    if status in ("closed", "archived") and status != previous:
        connection.execute(
            """INSERT INTO feedback_thread_closures(thread_id, closed_at) VALUES (?, ?)
            ON CONFLICT(thread_id) DO UPDATE SET closed_at=excluded.closed_at""",
            (thread_id, datetime.now(UTC).isoformat()),
        )


def append_replies(connection, by_id, query):
    for row in connection.execute(query):
        reply = dict(row)
        thread = by_id.get(reply.pop("thread_id"))
        if thread is not None:
            thread["replies"].append(reply)


class FeedbackStore:
    def __init__(self, connect: Callable[[], AbstractContextManager[sqlite3.Connection]]):
        self.connect = connect

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        with self.connect() as connection:
            initialize_reply_tables(connection)
            connection.execute("""CREATE TABLE IF NOT EXISTS site_feedback_threads (
                id TEXT PRIMARY KEY, payload TEXT NOT NULL, created TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open', read_through INTEGER NOT NULL DEFAULT 0)""")
            yield connection

    def threads(self, *, visible_only: bool = False) -> list[dict]:
        with self.connection() as connection:
            connection.execute("BEGIN")
            visibility = visible_feedback_sql("t.id", "t.created", "t.status")
            records = connection.execute(
                f"""SELECT t.* FROM site_feedback_threads t
                WHERE (? = 0 OR {visibility}) ORDER BY t.rowid DESC""",
                (visible_only,),
            )
            result = [
                dict(
                    json.loads(row["payload"]),
                    created=row["created"],
                    status=row["status"],
                    read_through=row["read_through"],
                    replies=[],
                )
                for row in records
            ]
            by_id = {thread["id"]: thread for thread in result}
            append_replies(
                connection,
                by_id,
                """SELECT r.* FROM site_feedback_replies r
                JOIN site_feedback_threads t ON t.id = r.thread_id ORDER BY r.id""",
            )
        return result

    def add_reply(self, thread_id: UUID, reply: Reply, actor: Literal["user", "agent"]) -> bool:
        with self.connection() as connection:
            result = connection.execute(
                """INSERT INTO site_feedback_replies(thread_id, actor, text, created)
                SELECT id, ?, ?, ? FROM site_feedback_threads
                WHERE id=? AND (status='open' OR ?='user')""",
                (actor, reply.text, datetime.now(UTC).isoformat(), str(thread_id), actor),
            )
            if result.rowcount and actor == "user":
                connection.execute(
                    "UPDATE site_feedback_threads SET status='open' WHERE id=?", (str(thread_id),)
                )
            return bool(result.rowcount)

    def create_thread(self, submission: Submission) -> dict:
        with self.connection() as connection:
            connection.execute(
                "INSERT OR IGNORE INTO site_feedback_threads(id, payload, created)"
                " VALUES (?, ?, ?)",
                (str(submission.id), submission.model_dump_json(), datetime.now(UTC).isoformat()),
            )
        return {"id": submission.id}

    def user_reply(self, thread_id: UUID, reply: Reply) -> dict:
        if not self.add_reply(thread_id, reply, "user"):
            raise HTTPException(409, "This feedback thread is unavailable.")
        return {"id": thread_id}

    def update_thread(self, thread_id: UUID, update: ThreadUpdate) -> dict:
        with self.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            key = str(thread_id)
            previous = connection.execute(
                "SELECT status FROM site_feedback_threads WHERE id=?",
                (key,),
            ).fetchone()
            if previous is None:
                raise HTTPException(404, "Feedback thread not found.")
            record_closure(connection, key, update.status, previous["status"])
            connection.execute(
                """UPDATE site_feedback_threads
                SET status=COALESCE(?, status),
                    read_through=MAX(read_through, COALESCE(
                        (SELECT MAX(id) FROM site_feedback_replies
                         WHERE thread_id=site_feedback_threads.id AND id<=?), 0))
                WHERE id=?""",
                (update.status, update.read_through, key),
            )
        return {"id": thread_id}


def create_router(
    store: FeedbackStore,
    *,
    prefix: str = "/api/site-feedback",
    list_threads: Callable[..., list[dict]] | None = None,
) -> APIRouter:
    """Mount the built-in routes with an optional application-provided inbox list."""
    router = APIRouter(prefix=prefix, tags=["site-feedback"])

    def list_page_threads() -> list[dict]:
        return store.threads(visible_only=True)

    router.add_api_route("", list_threads or list_page_threads, methods=["GET"])
    router.post("", status_code=201)(store.create_thread)
    router.post("/{thread_id}/replies", status_code=201)(store.user_reply)
    router.patch("/{thread_id}")(store.update_thread)
    return router
