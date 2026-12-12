"""Export the local wine list to the PDF offered on the same page."""

import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4173)
parser.add_argument("--browser", choices=("chromium", "chrome"), default="chromium")
args = parser.parse_args()
destination = Path(__file__).resolve().parents[1] / "carta-vinos" / "Carta_vinos_Perigallo.pdf"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome" if args.browser == "chrome" else None)
    page = browser.new_page()
    response = page.goto(f"http://127.0.0.1:{args.port}/carta-vinos/")
    if response is None or response.status != 200:
        raise SystemExit("Abre la vista previa local antes de generar la carta.")
    page.emulate_media(media="print")
    page.evaluate("document.fonts.ready")
    if not page.evaluate("""() => [...document.images].every(img => img.naturalWidth > 0) &&
        [...document.fonts].filter(font => font.family === 'Geist' && font.status === 'loaded').length === 2"""):
        raise SystemExit("No se han cargado los logotipos o las dos variantes de Geist.")
    page.pdf(path=destination, prefer_css_page_size=True, print_background=True, tagged=True)
    print(destination)
