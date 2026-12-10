"""Browser acceptance for the Voya New vendor editor, calendar, and QC."""
import io
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

base = os.getenv("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert base in ("http://127.0.0.1:3307/voya-new", "https://demo.dhisoft.in/voya-new")
timed = os.getenv("VOYA_NEW_V2_TIMED") == "true"
title = f"QA Munnar museum visit {'with transfers ' if timed else ''}{int(time.time())}"
india = timezone(timedelta(hours=5, minutes=30))
day = (datetime.now(india) + timedelta(days=3)).date()


def login(page, role):
    page.goto(base + "/", wait_until="domcontentloaded")
    page.get_by_role("button", name="Log in", exact=True).click()
    dialog = page.get_by_role("dialog", name="Welcome to Partner Hub")
    dialog.get_by_placeholder("Email or mobile number").fill(role + "@voya.demo")
    dialog.locator("input[type=password]").fill(os.environ[f"VOYA_NEW_{role.upper()}_PASSWORD"])
    dialog.locator("input[type=password]").press("Enter")
    page.wait_for_url("**/" + role + "/**")
    return {"Authorization": "Bearer " + page.evaluate("localStorage.getItem('voya-new_token')")}


def fill_fixture(page):
    fixture = Path(__file__).resolve().parents[2] / "activity-saas-frontend/src/assets/partner-experiences/munnar-jpg.jpg"
    buffer = io.BytesIO()
    Image.open(fixture).convert("RGB").resize((1800, 1200)).save(buffer, format="PNG")
    page.locator(".media-entry input[type=file]").set_input_files({
        "name": "museum-fixture.png", "mimeType": "image/png", "buffer": buffer.getvalue(),
    })
    page.locator(".media-entry").get_by_label("Description").fill("QA cover photo for test product.")
    page.get_by_role("button", name="Upload image", exact=True).click()
    expect(page.locator(".media-preview-card")).to_have_count(1)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.set_default_timeout(15000)
    page.on("response", lambda response: print("API", response.status, response.url.split("?")[0], response.text()[:430], flush=True) if response.status >= 400 and base + "/api/" in response.url else None)
    try:
        vendor = login(page, "vendor")
        page.goto(base + "/vendor/products/new", wait_until="domcontentloaded")
        page.get_by_label("Outlet for new product").select_option(label="Main outlet")
        page.get_by_role("button", name="Continue to product details").click()
        nav = page.get_by_role("navigation", name="Experience setup steps")
        def step(label):
            expect(nav.locator("[aria-current=step]")).to_contain_text(label)
            print("Verified " + label, flush=True)
        def field(label):
            return page.get_by_label(re.compile("^" + re.escape(label))).first
        def next_step():
            page.get_by_role("button", name="Next →").click()

        step("Basics")
        expect(page.get_by_role("button", name="Classic editor")).to_be_attached()
        expect(page.locator(".single-product-preview")).to_have_count(0)
        field("Product title").fill(title)
        field("Category").select_option(label="Adventure" if timed else "Attractions & landmarks")
        field("Sub-category").select_option(label="Trekking & hiking" if timed else "Museums & galleries")
        for name, value in [("Country", "India"), ("State / region", "Kerala"), ("Destination city", "Munnar")]:
            field(name).fill(value)
            page.get_by_role("option", name=value, exact=True).click()
        next_step()
        step("Details & photos")
        product_id = re.search(r"/products/([^/]+)/edit", page.url).group(1)
        for name, value in [
            ("Short summary", "See the museum collection on a date of your choice."),
            ("Full description", "Browse several rooms of exhibits covering the local history of tea and trade. A steward at the entrance can help visitors find the accessible route and the quiet galleries."),
            ("Highlights", "Tea exhibits, Local history, Accessible galleries"), ("What's included", "Museum admission"),
            ("What's not included", "Transfers and meals"),
        ]:
            field(name).fill(value)
        fill_fixture(page)
        next_step()
        step("Rate plans & pricing")
        field("Rate plan name").fill("General admission")
        page.get_by_label("Duration *", exact=True).fill("90")
        if timed:
            page.get_by_role("checkbox", name=re.compile("Transfers included")).check()
            field("Transfer type").select_option("Shared")
            field("Pickup areas").fill("Hotels in Munnar")
        else:
            field("Venue address").fill("Museum entrance, Munnar")
        page.get_by_role("button", name="Create rate plan").click()
        amount = page.get_by_label(re.compile("^Adult (guest price|net rate)"))
        amount.fill("850")
        if page.get_by_label("Adult MRP").count():
            page.get_by_label("Adult MRP").fill("1200")
        if timed:
            expect(page.get_by_label("Use time slots")).to_be_checked()
            field("Closes at").fill("11:00")
            page.get_by_role("button", name="Generate slots").click()
            expect(field("Slot 2 starts")).to_have_value("10:00")
            expect(field("Slot 2 ends")).to_have_value("11:00")
            field("Slot 2 spots").fill("7")
            field("Default spots per slot").fill("12")
        else:
            expect(page.get_by_label("Use time slots")).not_to_be_checked()
            field("Spots per day").fill("12")
        page.get_by_role("button", name="Save rate and schedule").click()
        expect(page.get_by_text(re.compile("Pricing and availability saved")).first).to_be_visible()
        next_step()
        step("Rate & availability calendar")
        if day.month != datetime.now(india).month:
            page.get_by_role("button", name="Next month").click()
        date_button = page.locator(f'.vendor-calendar-day[data-date="{day.isoformat()}"]')
        date_button.click()
        if timed:
            field("Apply to").select_option(label="09:00")
        field("Spots override").fill("9")
        field("Adult price override").fill("920")
        page.get_by_role("button", name="Save overrides").click()
        expect(page.get_by_text("Calendar overrides saved.")).to_be_visible()
        expect(date_button).to_contain_text("16 spots" if timed else "9 spots")
        for width in (1440, 768, 390):
            page.set_viewport_size({"width": width, "height": 920})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2"), f"Horizontal overflow at {width}px"
        next_step()
        step("Policies & submit")
        field("Fulfilment mode").select_option("AUTO")
        field("Operations contact").fill("Demo operator")
        field("Operations phone").fill("+919000000001")
        field("Operations email").fill("operator@example.invalid")
        page.locator(".review-fulfilment-details").get_by_label("Phone", exact=True).fill("+919000000002")
        page.get_by_role("button", name="Save fulfilment").click()
        expect(page.get_by_role("button", name="Submit for QC")).to_be_enabled()
        page.get_by_role("button", name="Submit for QC").click()
        expect(page.locator(".experience-readonly-banner")).to_contain_text("Under review")

        admin_page = browser.new_page(viewport={"width": 1440, "height": 920})
        admin = login(admin_page, "admin")
        admin_page.goto(base + "/admin/approvals", wait_until="domcontentloaded")
        row = admin_page.get_by_role("row").filter(has_text=title)
        expect(row).to_contain_text("Product QC")
        operator_id = admin_page.request.get(base + "/api/auth/me", headers=admin).json()
        operator_id = operator_id.get("id") or operator_id.get("sub")
        if operator_id:
            row.get_by_label(re.compile("Assignee for")).select_option(operator_id)
        row.get_by_role("button", name=re.compile("^Review")).click()
        qc = admin_page.get_by_role("dialog", name=title)
        expect(qc.get_by_text("Museum admission")).to_be_visible()
        expect(qc.get_by_role("button", name="Publish")).to_be_disabled()
        for checkbox in qc.get_by_role("checkbox").all():
            checkbox.check()
        qc.get_by_role("button", name="Publish").click()
        expect(qc).to_have_count(0)
        response = page.request.get(base + "/api/products/" + product_id, headers=vendor)
        assert response.ok and response.json()["status"] == "LIVE"
        print("Verified QC checklist and published product " + product_id, flush=True)
        if os.getenv("VOYA_NEW_RESULT"):
            Path(os.environ["VOYA_NEW_RESULT"]).write_text(product_id + "\n" + day.isoformat() + ("\n09:00" if timed else ""), encoding="utf-8")
    except Exception:
        for tab in browser.contexts[-1].pages:
            print(tab.url, tab.locator("body").inner_text()[-2400:], flush=True)
        raise
