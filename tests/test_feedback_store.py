from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from site_feedback import FeedbackStore, Reply, create_router, sqlite_connection


def test_feedback_store_runs_in_a_standalone_app(tmp_path):
    database = tmp_path / "comments.sqlite3"
    store = FeedbackStore(lambda: sqlite_connection(database))
    app = FastAPI()
    app.include_router(create_router(store, prefix="/comments"))
    client = TestClient(app)
    thread_id = uuid4()

    response = client.post(
        "/comments",
        json={
            "id": str(thread_id),
            "page": "/reports",
            "title": "Reports",
            "text": "Check this number",
            "element": {"name": "Total", "selector": "#total", "quote": "Total"},
        },
    )
    assert response.status_code == 201
    assert store.add_reply(thread_id, Reply(text="Checking it now"), "agent")
    (thread,) = client.get("/comments").json()
    assert thread["element"]["quote"] == "Total"
    (reply,) = thread["replies"]
    assert reply["text"] == "Checking it now"

    response = client.patch(
        f"/comments/{thread_id}",
        json={
            "status": "closed",
            "read_through": reply["id"],
        },
    )
    assert response.is_success
    (updated,) = client.get("/comments").json()
    assert updated["status"] == "closed"
    assert updated["read_through"] == reply["id"]
