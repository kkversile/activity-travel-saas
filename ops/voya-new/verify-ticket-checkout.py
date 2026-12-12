"""Exercise open-dated checkout and guest requirements in the Voya New browser."""
import os
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert base in ("http://127.0.0.1:3307/voya-new", "https://demo.dhisoft.in/voya-new")
product_id = Path(os.environ["VOYA_NEW_RESULT"]).read_text().strip()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 950})
    page.set_default_timeout(12000)
    api = base + "/api"
    logins = {
        role: page.request.post(api + "/auth/login", data={
            "email": role + "@voya.demo", "password": os.environ["VOYA_NEW_" + role.upper() + "_PASSWORD"],
        }).json()["accessToken"]
        for role in ("vendor", "agent")
    }
    data = page.request.get(api + "/products/" + product_id, headers={"Authorization": "Bearer " + logins["vendor"]}).json()
    title = next(rev["productName"] for rev in data["revisions"] if rev["status"] == "PUBLISHED")
    page.goto(base + "/")
    page.evaluate("token => localStorage.setItem('voya-new_token', token)", logins["agent"])
    page.goto(base + "/agent/marketplace", wait_until="domcontentloaded")
    expect(page.get_by_role("heading", name="Marketplace search")).to_be_visible()
    page.locator("select").filter(has=page.locator('option[value="open"]')).select_option("open")
    expect(page.get_by_placeholder("Service date")).to_have_count(0)
    page.get_by_label("Adults").fill("1")
    page.get_by_role("button", name="Search eligible supply").click()
    card = page.locator(".listing-card").filter(has_text=title)
    expect(card.get_by_text("Valid 90 days from purchase", exact=False)).to_be_visible()
    expect(card.get_by_text(re.compile("^From "))).to_be_visible()
    card.get_by_role("button", name="View details").click()
    page.get_by_role("button", name="Book this offer").click()
    page.get_by_label("Age", exact=True).fill("12")
    page.get_by_label("Weight (kg)", exact=True).fill("56")
    page.get_by_label("Height (cm)", exact=True).fill("169")
    page.get_by_label("This guest can swim").check()
    page.get_by_role("button", name="Preview current price & policy").click()
    expect(page.get_by_text("Confirm that none of the listed restrictions applies", exact=False)).to_be_visible()
    expect(page.get_by_text("Choose a ticket type that matches", exact=False)).to_be_visible()
    page.get_by_label("Age", exact=True).fill("27")
    page.get_by_label("I confirm none of these restrictions applies", exact=False).check()
    page.get_by_role("button", name="Preview current price & policy").click()
    expect(page.get_by_text("Ready to book", exact=True)).to_be_visible()
    print("Browser verified open-date search, listing summary, eligibility rejection and eligible booking preview.")
