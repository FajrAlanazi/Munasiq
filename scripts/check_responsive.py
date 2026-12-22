"""Measures every screen of the static build at phone, tablet and laptop sizes, in both directions.

Looks for sideways scrolling, controls cut off by the screen edge, text squeezed out of its box, and touch
targets under 44px on phone and tablet. Pass a folder as the first argument to keep screenshots.
"""
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from pages_server import BASE, Pages
from playwright.sync_api import sync_playwright

SIZES = {"mobile": (390, 844), "ipad": (820, 1180), "laptop": (1440, 900)}
SCREENS = ["", "team", "meetings", "email", "agent", "audit"]

MEASURE = """(touch) => {
  const out = [], W = document.documentElement.clientWidth, root = document.documentElement
  if (root.scrollWidth > W) out.push(`page scrolls sideways by ${root.scrollWidth - W}px`)
  // things inside a deliberate scroller (tables, tab bars) may run past the edge
  const inScroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return true }
  const seen = (e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.visibility !== 'hidden' && s.opacity !== '0' && r.width > 1 && r.height > 1 }
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.tagName).trim().slice(0, 30)
  for (const e of document.querySelectorAll('button, a[href], select, input, textarea, summary, h1, h2, p, label')) {
    if (!seen(e) || inScroller(e)) continue
    const r = e.getBoundingClientRect()
    if (r.left < -1 || r.right > W + 1) out.push(`off screen: ${name(e)}`)
  }
  if (touch) for (const e of document.querySelectorAll('button, a[href], select, input:not([type=radio]):not([type=checkbox]), textarea, summary')) {
    const r = e.getBoundingClientRect()
    if (seen(e) && r.height < 43.5) out.push(`small target ${Math.round(r.height)}px: ${name(e)}`)
  }
  for (const e of document.querySelectorAll('button, .card h2, td, th, [class*=rounded-md]')) {
    if (seen(e) && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).textOverflow !== 'ellipsis') out.push(`clipped text: ${name(e)}`)
  }
  return [...new Set(out)]
}"""


def main():
    keep = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if keep:
        keep.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", 8091), Pages)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://localhost:8091{BASE}"
    failed = 0

    def check(page, touch, size, lang, name):
        nonlocal failed
        page.wait_for_timeout(250)
        found = page.evaluate(MEASURE, touch)
        failed += len(found)
        print(f"{size:7}{lang}  {name:9}", "ok" if not found else found[:8])
        if keep:
            page.screenshot(path=str(keep / f"{size}-{lang}-{name}.png"))

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for size, (w, h) in SIZES.items():
            touch = size != "laptop"
            for lang in ("ar", "en"):
                ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=touch, is_mobile=touch, reduced_motion="reduce")
                ctx.add_init_script(f"localStorage.setItem('munassiq-lang', '{lang}'); localStorage.setItem('munassiq-theme', 'light')")
                page = ctx.new_page()
                for screen in SCREENS:
                    page.goto(url + screen)
                    page.locator("main .card").first.wait_for()
                    if screen == "agent":
                        page.get_by_role("textbox").fill("Generate a Word status report" if lang == "en" else "اكتب لي تقرير وورد عن أداء الفريق")
                        page.keyboard.press("Enter")
                        page.locator("main details").first.wait_for()
                    check(page, touch, size, lang, screen or "overview")
                page.goto(url)
                page.locator("[data-export]").click()
                check(page, touch, size, lang, "dialog")
                page.keyboard.press("Escape")
                page.locator("[data-chat]").click()
                check(page, touch, size, lang, "drawer")
                page.goto(url + "email")
                if size == "mobile":
                    page.locator("main ul button").first.click()
                    check(page, touch, size, lang, "message")
                with ctx.expect_page() as popup:
                    page.locator("article button").last.click()
                popup.value.wait_for_selector("section h2")
                check(popup.value, touch, size, lang, "portal")
                ctx.close()
        browser.close()
    print("problems:", failed)
    sys.exit(bool(failed))


main()
