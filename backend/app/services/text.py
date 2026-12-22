"""Arabic and English wording for dates and counts. Arabic nouns change form with the number."""
from datetime import date


def days_ar(n: int) -> str:
    if n == 1:
        return "يوم واحد"
    if n == 2:
        return "يومين"
    return f"{n} أيام" if 3 <= n <= 10 else f"{n} يومًا"


def days_en(n: int) -> str:
    return "1 day" if n == 1 else f"{n} days"


def count_ar(n: int, one: str, two: str, few: str, many: str) -> str:
    if n == 0:
        return f"لا {few}"
    if n == 1:
        return one
    if n == 2:
        return two
    return f"{n} {few}" if 3 <= n <= 10 else f"{n} {many}"


def tasks_ar(n: int) -> str:
    return "لا مهام" if n == 0 else count_ar(n, "مهمة واحدة", "مهمتان", "مهام", "مهمة")


def tasks_en(n: int) -> str:
    return "no tasks" if n == 0 else "1 task" if n == 1 else f"{n} tasks"


_MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]


def day_ar(d: date | str) -> str:
    d = date.fromisoformat(d[:10]) if isinstance(d, str) else d
    return f"{d.day} {_MONTHS_AR[d.month - 1]} {d.year}"


def day_en(d: date | str) -> str:
    d = date.fromisoformat(d[:10]) if isinstance(d, str) else d
    return f"{d.day} {d:%b} {d.year}"
