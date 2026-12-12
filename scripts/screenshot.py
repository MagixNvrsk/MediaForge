#!/usr/bin/env python3
"""Скриншоты UI MediaForge (renderer в демо-режиме браузера). Один запуск -> выход."""
import glob, pathlib
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent.parent
url = (root / "src/renderer/index.html").as_uri()
chrome = next(iter(glob.glob("/opt/ms-playwright/*/chrome-linux64/chrome")), None)
out_dir = root / "docs"; out_dir.mkdir(exist_ok=True)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=chrome, args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1360, "height": 860})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(url)
    page.wait_for_timeout(3500)
    page.screenshot(path=str(out_dir / "screenshot-dark.png"))
    page.click("#btnTheme")
    page.wait_for_timeout(600)
    page.screenshot(path=str(out_dir / "screenshot-light.png"))
    print("queue rows:", page.locator(".qrow").count(), "| presets:", page.locator(".preset").count())
    print("page errors:", errors[:5] if errors else "none")
    browser.close()
print("saved docs/screenshot-dark.png, docs/screenshot-light.png")
