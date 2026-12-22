"""Writes the demo project to frontend/src/demo/data.json so the browser version uses the same data as the server."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.demo_data import BLOCKERS, CALL_SCRIPT, MEMBERS, PHASES, TASKS  # noqa: E402

out = ROOT / "frontend" / "src" / "demo" / "data.json"
out.parent.mkdir(exist_ok=True)
lines = [f'  "{k}": [\n' + ",\n".join("    " + json.dumps(r, ensure_ascii=False) for r in rows) + "\n  ]"
         for k, rows in (("members", MEMBERS), ("phases", PHASES), ("tasks", TASKS), ("blockers", BLOCKERS), ("script", CALL_SCRIPT))]
out.write_text("{\n" + ",\n".join(lines) + "\n}\n")
