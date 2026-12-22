import zipfile
from datetime import date
from io import BytesIO

import pytest
from docx import Document

from app.database import fetch_one
from app.services.meeting_service import parse_due


def test_overview_has_everything_the_dashboard_draws(client):
    o = client.get("/api/overview").json()
    assert [k["key"] for k in o["kpis"]] == ["completion", "spi", "on_time", "resolution"]
    assert all(k["value"] is not None and len(k["spark"]) == 8 for k in o["kpis"])
    assert sum(o["breakdown"].values()) == len(o["tasks"]) == 20
    assert o["trend"][-1]["day"] == o["as_of"]


@pytest.mark.parametrize("query,check", [
    ("phase=2", lambda t: t["workstream_id"] == 2), ("member=3", lambda t: t["assignee_id"] == 3),
    ("priority=critical", lambda t: t["priority"] == "critical"), ("weeks=4", lambda t: t["status"] != "todo")])
def test_slicers(client, query, check):
    tasks = client.get(f"/api/overview?{query}").json()["tasks"]
    assert 0 < len(tasks) < 20 and all(map(check, tasks))


def test_empty_slice_does_not_crash(client):
    o = client.get("/api/overview?phase=1&member=5").json()
    assert o["tasks"] == [] and o["kpis"][1]["value"] is None


def test_completing_a_task_moves_the_kpis(client, conn):
    before = client.get("/api/overview").json()["kpis"][0]["value"]
    path = client.post(f"/api/emails/{fetch_one(conn, 'SELECT id FROM emails WHERE task_id=7')['id']}/demo-link").json()["path"]
    client.post("/api/action/submit", json={"token": path.split("/")[-1], "action": "complete"})
    assert client.get("/api/overview").json()["kpis"][0]["value"] > before


@pytest.mark.parametrize("message,tool,kind", [
    ("اكتب لي تقرير وورد عن أداء الفريق", "generate_word_report", "workload"),
    ("Generate a Word status report", "generate_word_report", "weekly"),
    ("وش وضع المشروع", "query_project_kpis", None),
    ("Send Omar a link for his task", "send_magic_link_nudge", None),
    ("أرسل رابط المهمة لعمر", "send_magic_link_nudge", None),
    ("نبّه أصحاب المهام المتأخرة", "scan_bottlenecks", None)])
def test_chat_picks_the_tool(client, message, tool, kind):
    r = client.post("/api/chat", json={"message": message}).json()
    assert [t["tool"] for t in r["trace"]] == [tool] and r["trace"][0]["status"] == "ok"
    assert r["ar"] and r["en"]
    if kind:
        assert r["trace"][0]["args"]["kind"] == kind and r["report"]["id"]


def test_dont_send_means_dont_send(client, conn):
    before = fetch_one(conn, "SELECT count(*) n FROM emails")["n"]
    client.post("/api/chat", json={"message": "Show me the risks but do not send reminders"})
    assert fetch_one(conn, "SELECT count(*) n FROM emails")["n"] == before


def test_nudge_cooldown(client):
    first = client.post("/api/agent/sweep").json()["data"]
    seen = set(first["sent"])
    while first["sent"]:
        first = client.post("/api/agent/sweep").json()["data"]
        assert not seen & set(first["sent"])
        seen |= set(first["sent"])


@pytest.mark.parametrize("lang", ["ar", "en"])
@pytest.mark.parametrize("kind,prompt", [("weekly", ""), ("risks", ""), ("workload", ""), ("custom", "meeting decisions and tasks for Omar")])
def test_word_report_opens_and_reads_the_right_way(client, lang, kind, prompt):
    rid = client.post("/api/reports", json={"kind": kind, "lang": lang, "prompt": prompt}).json()["id"]
    data = client.get(f"/api/reports/{rid}/docx").content
    doc = Document(BytesIO(data))
    assert len(doc.tables) >= 3
    xml = zipfile.ZipFile(BytesIO(data)).read("word/document.xml").decode()
    footer = zipfile.ZipFile(BytesIO(data)).read("word/footer1.xml").decode()
    assert ("فجر عاطف العنزي" if lang == "ar" else "Fajr Atif Alanazi") in footer
    assert ("w:bidiVisual" in xml and "<w:rtl/>" in xml) == (lang == "ar")


def test_action_item_needs_a_person(client):
    item = next(i for m in client.get("/api/meetings").json() for i in m["items"] if i["kind"] == "action")
    assert item["task_id"] is None
    assert client.post(f"/api/meetings/items/{item['id']}/plan").json()["code"].startswith("PM-")
    assert client.post(f"/api/meetings/items/{item['id']}/plan").status_code == 409


def test_minutes_from_the_demo_call(client):
    m = client.post("/api/meetings/call", json={"script_lines": 11}).json()
    assert sum(i["kind"] == "decision" for i in m["items"]) == 3
    assert [i["owner_id"] for i in m["items"] if i["kind"] == "action"] == [6, 7, 2, 5]
    assert sum(x["quarantined"] for x in m["lines"]) == 1


def test_due_dates():
    base = date(2026, 12, 21)  # a Monday
    assert parse_due("by Wednesday", base) == date(2026, 12, 23)
    assert parse_due("بحلول الأربعاء", base) == date(2026, 12, 23)
    assert parse_due("next Monday", base) == date(2026, 12, 28)
    assert parse_due("someday", base) is None
