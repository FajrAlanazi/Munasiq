import os
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.update(APP_MODE="demo", LLM_PROVIDER="demo", SWEEP_MINUTES="0", SECRET_KEY="test-" * 8,
                  WEBHOOK_SECRET="hook-secret", ALLOWED_HOSTS="testserver", COORDINATOR_KEY="c" * 30, VIEWER_KEY="v" * 30,
                  PUBLIC_URL="http://testserver", DATABASE_PATH=str(Path(tempfile.mkdtemp()) / "t.db"))

from fastapi.testclient import TestClient  # noqa: E402

from app.auth import limiter  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.database import connect  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture
def conn(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "database_path", tmp_path / "t.db")
    limiter.reset()
    with TestClient(create_app()):
        c = connect()
        yield c
        c.close()


@pytest.fixture
def client(conn):
    c = TestClient(create_app())
    c.post("/api/login", json={"demo_role": "coordinator"})
    return c


@pytest.fixture
def viewer(conn):
    c = TestClient(create_app())
    c.post("/api/login", json={"demo_role": "viewer"})
    return c
