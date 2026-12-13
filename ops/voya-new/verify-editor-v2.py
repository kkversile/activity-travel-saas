"""Browser acceptance for the Voya New vendor editor, calendar, and QC."""
import base64
import hashlib
import hmac
import io
import json
import os
import struct
import uuid
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

base = os.getenv("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert base in ("http://127.0.0.1:3307/voya-new", "http://127.0.0.1:3309/voya-new", "http://127.0.0.1:3311/voya-new", "https://demo.dhisoft.in/voya-new")
staff_file = os.getenv("VOYA_NEW_FOLLOWUP_STAFF")
staff = json.loads(Path(staff_file).read_text(encoding="utf-8")) if staff_file else None
heic_file = os.getenv("VOYA_NEW_HEIC")
with_extras = os.getenv("VOYA_NEW_WITH_ADD_ONS") == "true"

def authenticator_code(key):
    message = struct.pack('>Q', int(time.time()) // 30)
    digest = hmac.new(base64.b32decode(key), message, hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((int.from_bytes(digest[offset:offset + 4], 'big') & 0x7fffffff) % 1_000_000).zfill(6)

timed = os.getenv("VOYA_NEW_V2_TIMED") == "true"
verify_agreement = os.getenv("VOYA_NEW_VERIFY_AGREEMENT") == "true"
verify_net_floor = os.getenv("VOYA_NEW_VERIFY_NET_FLOOR") == "true"
assert not (verify_agreement or verify_net_floor) or base.startswith("http://127.0.0.1:")
assert not (verify_net_floor and (timed or verify_agreement))
title = f"QA Munnar museum visit {'with transfers ' if timed else ''}{int(time.time())}"
india = timezone(timedelta(hours=5, minutes=30))
day = (datetime.now(india) + timedelta(days=3)).date()


def login(page, role):
    page.goto(base + "/", wait_until="domcontentloaded")
    page.get_by_role("button", name="Log in", exact=True).click()
    dialog = page.get_by_role("dialog", name="Welcome to Partner Hub")
    account = staff if role == 'admin' and staff else None
    dialog.get_by_placeholder("Email or mobile number").fill(account["email"] if account else role + "@voya.demo")
    dialog.locator("input[type=password]").fill(account["password"] if account else os.environ[f"VOYA_NEW_{role.upper()}_PASSWORD"])
    dialog.locator("input[type=password]").press("Enter")
    if account:
        expect(dialog.get_by_role("heading", name="Staff two-step sign-in")).to_be_visible()
        assert page.evaluate("localStorage.getItem('voya-new_token')") is None
        dialog.get_by_label("Staff setup code").fill(account["setupCode"])
        dialog.get_by_role("button", name="Continue to authenticator").click()
        setup = dialog.get_by_label("Authenticator setup key")
        expect(setup).to_be_visible()
        key = setup.input_value()
        test_code = authenticator_code(key)
        dialog.get_by_label("6-digit authenticator code").fill(test_code)
        dialog.get_by_role("button", name="Verify and sign in").click()
        page.wait_for_url("**/admin/**")
        challenge = page.request.post(base + "/api/auth/login", data={"email": account["email"], "password": account["password"]})
        assert challenge.ok and challenge.json()["staffChallenge"]["step"] == "verify" and "accessToken" not in challenge.json()
        replay = page.request.post(base + "/api/auth/staff/verify", data={"challengeId": challenge.json()["staffChallenge"]["id"], "code": test_code})
        assert replay.status == 401
        print("Verified browser staff enrollment, sign-in and one-time code replay protection", flush=True)
    page.wait_for_url("**/" + role + "/**")
    return {"Authorization": "Bearer " + page.evaluate("localStorage.getItem('voya-new_token')")}


def fill_fixture(page):
    fixture = Path(__file__).resolve().parents[2] / "activity-saas-frontend/src/assets/partner-experiences/munnar-jpg.jpg"
    buffer = io.BytesIO()
    Image.open(fixture).convert("RGB").resize((1800, 1200)).save(buffer, format="PNG")
    png = {"name": "museum-fixture.png", "mimeType": "image/png", "buffer": buffer.getvalue()}
    if heic_file:
        page.locator(".media-entry input[type=file]").set_input_files([
            png, {"name": "gallery-fixture.heic", "mimeType": "image/heic", "buffer": Path(heic_file).read_bytes()},
            {"name": "invalid-fixture.heic", "mimeType": "image/heic", "buffer": b"invalid photo"},
        ])
        page.get_by_role("button", name="Upload photos", exact=True).click(timeout=15000)
        expect(page.get_by_text("2 uploaded · 1 need attention.", exact=True)).to_be_visible(timeout=35000)
        expect(page.locator(".media-preview-card")).to_have_count(2)
        page.get_by_role("button", name="Remove invalid-fixture.heic from upload").click()
        page.get_by_role("button", name="Move gallery-fixture up").click()
        expect(page.locator(".media-preview-card").first.get_by_text("gallery-fixture", exact=False)).to_be_visible()
        expect(page.locator(".media-preview-card").first.locator("img")).to_have_js_property("complete", True)
        upload_id = str(uuid.uuid4())
        draft_path = re.search(r"/products/([^/]+)/edit", page.url).group(1)
        bearer = {"Authorization": "Bearer " + page.evaluate("localStorage.getItem('voya-new_token')")}
        product = page.request.get(base + "/api/products/" + draft_path, headers=bearer).json()
        revision = next(item for item in product["revisions"] if item["status"] == "DRAFT")
        upload_path = base + "/api/product-revisions/" + revision["id"] + "/media/upload"
        for _ in range(2):
            uploaded = page.request.post(upload_path, headers=bearer, multipart={"file": png, "kind": "IMAGE", "uploadId": upload_id})
            assert uploaded.ok and uploaded.json()["id"] == upload_id, uploaded.status
        updated = page.request.get(base + "/api/products/" + draft_path, headers=bearer).json()
        updated = next(item for item in updated["revisions"] if item["id"] == revision["id"])
        assert len(updated["media"]) == 3
        print("Verified mixed HEIC/PNG batch, per-file failure, cover reorder and safe upload retries", flush=True)
        return
    page.locator(".media-entry input[type=file]").set_input_files(png)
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
        nav = page.get_by_role("navigation", name="Experience setup steps")
        outlet_choice = page.get_by_label("Outlet for new product")
        expect(nav.or_(outlet_choice)).to_be_visible()
        if outlet_choice.is_visible():
            outlet_choice.select_option(label="Main outlet")
            page.get_by_role("button", name="Continue to product details").click()
        def step(label):
            expect(nav.locator("[aria-current=step]")).to_contain_text(label, timeout=20000)
            print("Verified " + label, flush=True)
        def field(label):
            return page.get_by_label(re.compile("^" + re.escape(label))).first
        def next_step():
            page.get_by_role("button", name="Next →").click()

        step("Basics")
        expect(page.get_by_role("button", name=re.compile(r"^(Classic|New) editor$"))).to_have_count(0)
        expect(page.locator(".single-product-preview")).to_have_count(0)
        if verify_net_floor or os.getenv("VOYA_NEW_SKIP_AI") == "true":
            field("Product title").fill(title)
        else:
            field("Product title").fill(title.replace("museum", " museum"))
            page.get_by_role("button", name="Improve title with AI").click()
            page.get_by_role("button", name="Use suggestion", exact=True).click()
            expect(field("Product title")).to_have_value(title)
        field("Category").select_option(label="Adventure" if timed else "Attractions & landmarks")
        page.get_by_role("button", name="Trekking & hiking" if timed else "Museums & galleries", exact=True).click()
        next_step()
        for name, value in [("Country", "India"), ("State / region", "Kerala"), ("Destination city", "Munnar")]:
            field(name).fill(value)
            page.get_by_role("option", name=value, exact=True).click()
        next_step()
        step("Details & photos")
        product_id = re.search(r"/products/([^/]+)/edit", page.url).group(1)
        for name, value in [
            ("Short summary", "See the museum collection on a date of your choice."),
            ("Full description", "Browse several rooms of exhibits covering the local history of tea and trade. A steward at the entrance can help visitors find the accessible route and the quiet galleries."),
            ("Highlights", "Tea exhibits\nLocal history\nAccessible galleries"), ("What's included", "Museum admission"),
            ("What's not included", "Transfers and meals"),
        ]:
            field(name).fill(value)
        fill_fixture(page)
        next_step()
        step("Rate plans & pricing")
        field("Rate plan name").fill("General admission")
        page.get_by_label("Duration", exact=True).fill("90")
        if timed:
            page.get_by_role("group", name="Transfers included").get_by_text("Yes", exact=True).click()
            page.get_by_text("Pickup PIN codes (required)", exact=False).click()
            field("Pickup areas").fill("Hotels in Munnar")
            field("Standard pickup PIN codes").fill("685612")
            field("Distant pickup PIN codes").fill("685561")
            field("Extra charge for far pickup").fill("180")
        else:
            field("Venue address").fill("Museum entrance, Munnar")
            field("Venue latitude").fill("10.0939")
            field("Venue longitude").fill("77.0604")
        expect(page.get_by_role("button", name="Create rate plan")).to_have_count(0)
        amount = page.get_by_label(re.compile("^Adult (selling price|net rate)"))
        amount.fill("850")
        if page.get_by_label("Adult MRP").count():
            page.get_by_label("Adult MRP").fill("1200")
        if timed:
            expect(page.get_by_role("group", name="Does it run in time slots?").get_by_text("Yes")).to_have_attribute("aria-pressed", "true")
            expect(page.get_by_label("Slot length in minutes")).to_have_value("30")
            page.get_by_label("Slot length in minutes").select_option("60")
            field("Closes at").fill("11:00")
            page.get_by_role("button", name="Generate slots").click()
            expect(field("Slot 2 starts")).to_have_value("10:00")
            expect(field("Slot 2 ends")).to_have_value("11:00")
            field("Slot 2 spots").fill("7")
            field("Default spots per slot").fill("12")
        else:
            expect(page.get_by_role("group", name="Does it run in time slots?").get_by_text("No")).to_have_attribute("aria-pressed", "true")
            field("Spots per day").fill("12")
        if verify_net_floor:
            expect(page.get_by_text("Your agreement · Net rate")).to_be_visible()
            field("Adult MRP").fill("849.99")
            page.get_by_role("button", name="Save draft", exact=True).first.click()
            expect(page.get_by_text("Enter an MRP at least as high as the highest net rate.", exact=True).first).to_be_visible()
            field("Adult MRP").fill("850")
        if verify_agreement:
            field("Adult MRP").fill("800")
            page.get_by_role("button", name="Save draft", exact=True).first.click()
            expect(page.get_by_text("Enter an MRP at least as high as the highest selling price.", exact=False).first).to_be_visible()
            field("Adult MRP").fill("1200")
            page.get_by_text("Offer higher commission", exact=True).click()
            field("Offered commission %").fill("15")
            expect(page.locator(".vendor-price-table")).to_contain_text("29% off")
            expect(page.locator(".vendor-price-table")).to_contain_text("Commission 15%")
        if with_extras:
            page.get_by_text("Add-ons guests can buy", exact=True).click()
            page.get_by_role("button", name="Add an extra").click()
            field("Add-on 1 name").fill("GoPro video")
            field("Add-on 1 price").fill("180")
        page.get_by_role("button", name="Save draft", exact=True).first.click()
        expect(page.get_by_text(re.compile("Pricing and availability saved")).first).to_be_visible()
        next_step()
        step("Rates & availability")
        if day.month != datetime.now(india).month:
            page.get_by_role("button", name="Next month").click()
        date_button = page.locator(f'.vendor-calendar-day[data-date="{day.isoformat()}"]')
        date_button.click()
        slot_label = "09:00–10:00" if timed else "Day"
        page.get_by_role("table").get_by_label("Spots · " + slot_label, exact=True).fill("9")
        day_price = "850" if verify_net_floor else "920"
        page.get_by_role("table").get_by_label("Adult price · " + slot_label, exact=True).fill(day_price)
        if timed:
            page.get_by_role("table").get_by_label("Adult price · 10:00–11:00", exact=True).fill("980")
            page.get_by_role("table").get_by_label("Open · 10:00–11:00", exact=True).uncheck()
        page.get_by_role("button", name="Apply to selected dates").click()
        expect(page.get_by_text("Calendar overrides saved.")).to_be_visible()
        expect(date_button).to_contain_text("9 spots")
        expect(date_button).to_contain_text(day_price)
        if timed:
            expect(page.get_by_role("table").get_by_label("Adult price · 10:00–11:00", exact=True)).to_have_value("980")
            expect(page.get_by_role("table").get_by_label("Open · 10:00–11:00", exact=True)).not_to_be_checked()
            page.get_by_role("button", name=re.compile(r"^Reset .*10:00$")).click()
            expect(page.get_by_text("Selected overrides cleared.")).to_be_visible()
            expect(date_button).to_contain_text("16 spots")
            expect(page.get_by_role("table").get_by_label("Open · 10:00–11:00", exact=True)).to_be_checked()
            expect(page.get_by_role("table").get_by_label("Adult price · 09:00–10:00", exact=True)).to_have_value("920")
        if verify_agreement and timed:
            nav.get_by_role("button", name=re.compile("Rate plans & pricing")).click()
            expect(field("Adult MRP")).to_have_value("1200")
            field("Adult MRP").fill("900")
            page.get_by_role("button", name="Save draft", exact=True).first.click()
            expect(page.get_by_text(re.compile("MRP is too low for the adult override")).first).to_be_visible()
            page.get_by_role("button", name="Discard rate edits and review calendar").click()
            expect(nav.locator("[aria-current=step]")).to_contain_text("Rates & availability")
            expect(page.get_by_role("table").get_by_label("Adult price · 09:00–10:00", exact=True)).to_have_value("920")
            page.get_by_role("table").get_by_label("Adult price · 09:00–10:00", exact=True).fill("890")
            page.get_by_role("button", name="Apply to selected dates").click()
            expect(page.get_by_text("Calendar overrides saved.")).to_be_visible()
            nav.get_by_role("button", name=re.compile("Rate plans & pricing")).click()
            expect(field("Adult MRP")).to_have_value("1200")
            field("Adult MRP").fill("900")
            page.get_by_role("button", name="Save draft", exact=True).first.click()
            expect(page.get_by_text(re.compile("Pricing and availability saved")).first).to_be_visible()
            field("Adult MRP").fill("1200")
            page.get_by_role("button", name="Save draft", exact=True).first.click()
            expect(page.get_by_text(re.compile("Pricing and availability saved")).first).to_be_visible()
            next_step()
            date_button.click()
            page.get_by_role("table").get_by_label("Adult price · 09:00–10:00", exact=True).fill("920")
            page.get_by_role("button", name="Apply to selected dates").click()
            expect(page.get_by_text("Calendar overrides saved.")).to_be_visible()
            print("Verified MRP reduction is blocked until the existing slot override is corrected", flush=True)
        for width in (1440, 768, 390):
            page.set_viewport_size({"width": width, "height": 920})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2"), f"Horizontal overflow at {width}px"
        page.get_by_role("button", name="Skip, use normal prices every day").click()
        step("Policies & submit")
        for label in ("Full name of each guest", "Phone"):
            expect(page.get_by_role("button", name=label, exact=True)).to_have_attribute("aria-pressed", "true")
        for label in ("Gender", "Nationality", "Weight"):
            expect(page.get_by_role("button", name=label, exact=True)).to_have_attribute("aria-pressed", "false")
        expect(page.get_by_role("button", name="Pickup hotel", exact=True)).to_have_count(0)
        page.get_by_role("button", name="Preview listing", exact=True).click()
        expect(page.locator(".single-product-preview")).to_be_visible()
        page.get_by_role("button", name="Hide preview", exact=True).click()
        field("Fulfilment mode").select_option("AUTO")
        field("Operations contact").fill("Demo operator")
        field("Operations phone").fill("+919000000001")
        field("Operations email").fill("operator@example.invalid")
        page.locator(".review-fulfilment-details").get_by_label("Phone", exact=True).fill("+919000000002")
        page.get_by_role("button", name="Save fulfilment").click()
        expect(page.get_by_role("button", name="Submit for review")).to_be_enabled()
        page.get_by_role("button", name="Submit for review").click()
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
        if with_extras:
            expect(qc.get_by_text("GoPro video · 180.00")).to_be_visible()
        qc.get_by_role("button", name="Publish").click()
        expect(qc).to_have_count(0)
        response = page.request.get(base + "/api/products/" + product_id, headers=vendor)
        assert response.ok and response.json()["status"] == "LIVE"
        print("Verified QC checklist and published product " + product_id, flush=True)
        if verify_agreement or verify_net_floor:
            api = base + "/api"
            activated = admin_page.request.post(api + "/admin/distribution/products/" + product_id + "/activate-agent", headers=admin, data={})
            assert activated.ok, activated.text()
            outlet = re.search(r"outletId=([^&]+)", page.url).group(1)
            suffix = "?outletId=" + outlet
            rate = page.request.get(api + "/products/" + product_id + "/prices-availability" + suffix, headers=vendor).json()["options"][0]["ratePlans"][0]
            schedule = rate["schedules"][0]
            cal = api + "/products/" + product_id + "/rate-plans/" + rate["id"] + "/calendar/" + schedule["id"]
            invalid = page.request.patch(cal + suffix, headers=vendor, data={"edits":[{"date":day.isoformat(),"slot": "09:00" if timed else "DATE","pricePatch":{"ADULT":"1201"}}]})
            assert invalid.status == 400
            stock = page.request.get(cal + suffix + "&from=" + day.isoformat() + "&to=" + day.isoformat(), headers=vendor).json()
            session = next(item for item in stock["sessions"] if item["sessionKey"] == ("09:00" if timed else "DATE"))
            assert session["inventoryState"]["totalCapacity"] == 9
            buyer = browser.new_page()
            agent = login(buyer, "agent")
            ctx = {"serviceDate":day.isoformat(), "travellers":[{"travellerType":"ADULT","quantity":1}]}
            listing = buyer.request.post(api + "/marketplace/products/" + product_id + "/view", headers=agent, data=ctx)
            assert listing.ok, listing.text()
            offer = next(row for variant in listing.json()["variants"] for row in variant["offers"] if row["sessionId"] and row.get("localStartTime") == session.get("localStartTime"))
            request = {"ratePlanId": rate["id"], "sessionId": offer["sessionId"], "travellers": ctx["travellers"],
                "travellerDetails": [{"travellerType":"ADULT","quantity":1,"fullName":"Test guest","age":30,"isLead":True,"phone":"+919000000001"}],
                "bookingAnswers": {}}
            if verify_net_floor:
                result = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data=request)
                assert result.ok, result.text()
                quote = result.json()
                assert quote["eligible"] and quote["price"]["finalAmount"] == "850.00", quote
                booking = {**request, "customerName": "Test guest", "expectedQuoteFingerprint": quote["quoteFingerprint"],
                    "expectedCancellationPolicyFingerprint": quote["cancellationPolicyFingerprint"],
                    "expectedContextFingerprint": quote["contextFingerprint"], "cancellationPolicyAcknowledged": True}
                booked = buyer.request.post(api + "/agent/bookings", headers={**agent, "Idempotency-Key": str(uuid.uuid4())}, data=booking)
                assert booked.ok and float(booked.json()["amount"]) == 850, booked.text()
                print("Verified net-rate equality at save, calendar override, QC, quote and booking. An MRP below net is rejected.", flush=True)
            else:
                assert offer["price"]["ticketMrp"] == "1200.00", offer["price"]
        if verify_agreement:
            if timed:
                request["pickupDetails"] = {"address":"QA hotel","landmark":"Gate","phone":"+919000000001"}
                unselected = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data=request).json()
                assert not unselected["eligible"] and unselected["pickup"]["pricedByPostalCode"], unselected
                request["pickupDetails"]["postalCode"] = "689999"
                unavailable = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data=request).json()
                assert not unavailable["eligible"] and any("Pickup is unavailable" in gate["message"] for gate in unavailable["gates"]), unavailable
                request["pickupDetails"]["postalCode"] = "685612"
            normal = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data=request)
            assert normal.ok and normal.json()["price"]["finalAmount"] == "892.00", normal.json()
            vendor_quote = page.request.post(api + "/vendor/promotions/preview" + suffix, headers=vendor, data={
                "ratePlanId": rate["id"], "serviceDate": day.isoformat(), "discountType": "PERCENT", "value": 10,
                "stackWithPlatform": False, "travellerType": "ADULT", "partySize": 1})
            assert vendor_quote.ok, vendor_quote.text()
            assert vendor_quote.json()["discountedPrice"] == "828.00", vendor_quote.json()
            assert vendor_quote.json()["commission"] == "124.00", vendor_quote.json()
            assert vendor_quote.json()["vendorPayable"] == "704.00", vendor_quote.json()
            promotion = page.request.post(api + "/vendor/promotions" + suffix, headers=vendor, data={
                "productIds":[product_id], "name":"QA discounted commission", "promotionType":"PERCENTAGE_OFF",
                "discountPercent":10, "startsAt":day.isoformat(), "endsAt":day.isoformat()})
            assert promotion.ok, promotion.text()
            quote = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data=request).json()
            assert quote["eligible"] and quote["price"]["finalAmount"] == "803.00", quote
            assert quote["price"]["ticketMrp"] == "1200.00"
            assert {(row["code"],row["appliesPerTraveller"]) for row in quote["questions"]} == {("traveller_name",True),("mobile",False)}, quote["questions"]
            request.update({"customerName":"Test guest","expectedQuoteFingerprint":quote["quoteFingerprint"],
                "expectedCancellationPolicyFingerprint":quote["cancellationPolicyFingerprint"],"expectedContextFingerprint":quote["contextFingerprint"],
                "cancellationPolicyAcknowledged":True,"priceChangeAcknowledged":True})
            booked = buyer.request.post(api + "/agent/bookings", headers={**agent, "Idempotency-Key":str(uuid.uuid4())}, data=request)
            assert booked.ok, booked.text()
            if os.getenv("VOYA_NEW_VERIFY_BOOKING"):
                Path(os.environ["VOYA_NEW_VERIFY_BOOKING"]).write_text(booked.json()["id"], encoding="utf-8")
            print("Verified MRP rejection, customer comparison price, discounted quote and booking", flush=True)
            if timed:
                request["pickupDetails"]["postalCode"] = "685561"
                request["pickupOption"] = "STANDARD"
                stale = buyer.request.post(api + "/agent/bookings", headers={**agent, "Idempotency-Key":str(uuid.uuid4())}, data=request)
                assert stale.status == 409 and stale.json()["code"] == "PRICE_CHANGED", stale.text()
                preview_keys = ("ratePlanId", "sessionId", "travellers", "travellerDetails", "bookingAnswers", "pickupDetails", "pickupOption")
                distant_response = buyer.request.post(api + "/agent/bookings/preview", headers=agent, data={key:request[key] for key in preview_keys})
                assert distant_response.ok, distant_response.text()
                distant = distant_response.json()
                assert distant["eligible"] and distant["price"]["finalAmount"] == "983.00", distant
                assert distant["price"]["ticketAmount"] == "803.00" and distant["price"]["ticketMrp"] == "1200.00"
                assert distant["price"]["addOns"] == [{"id":"distant-pickup","name":"Distant pickup fee","price":"180.00","quantity":1,"amount":"180.00"}]
                request.update({"expectedQuoteFingerprint":distant["quoteFingerprint"],
                    "expectedCancellationPolicyFingerprint":distant["cancellationPolicyFingerprint"],"expectedContextFingerprint":distant["contextFingerprint"]})
                phone = request["travellerDetails"][0].pop("phone")
                no_phone = buyer.request.post(api + "/agent/bookings", headers={**agent, "Idempotency-Key":str(uuid.uuid4())}, data=request)
                assert no_phone.status == 409 and "BOOKING_ANSWER_REQUIRED:mobile" in no_phone.text(), no_phone.text()
                request["travellerDetails"][0]["phone"] = phone
                distant_booking = buyer.request.post(api + "/agent/bookings", headers={**agent, "Idempotency-Key":str(uuid.uuid4())}, data=request)
                assert distant_booking.ok, distant_booking.text()
                assert distant_booking.json()["snapshot"]["addOns"][0]["amount"] == "180.00", distant_booking.json()
                supplied = distant_booking.json()["snapshot"]["pickupSnapshot"]["supplied"]
                assert supplied["option"] == "DISTANT" and supplied["postalCode"] == "685561", supplied
                print("Verified address-based matching, unavailable PINs, stale-price rejection, and the booked agent pickup fee", flush=True)
            page.goto(base + "/vendor/agreement")
            expect(page.get_by_role("heading", name="Agreement", exact=True)).to_be_visible()
            expect(page.get_by_role("heading", name="Where your products are sold")).to_be_visible()
            expect(page.get_by_text("MakeMyTrip", exact=True)).to_be_visible()
            expect(page.locator(".agreement-terms > div").filter(has_text="Travel agents").get_by_text("ON", exact=True)).to_be_visible()
            expect(page.get_by_role("row").filter(has_text=title)).to_contain_text("15%")
            note = "QA channel request " + str(int(time.time()))
            page.get_by_role("button", name="Ask to change channels").click()
            page.get_by_label("Which channels would you like to change?").fill(note)
            page.get_by_role("button", name="Send request").click()
            expect(page.get_by_text("Request awaiting Supply review")).to_be_visible()
            admin_page.reload()
            row = admin_page.get_by_role("row").filter(has_text="Channel change request")
            expect(row).to_have_count(1)
            row.get_by_role("button", name=re.compile("^Review")).click()
            expect(admin_page.get_by_role("dialog").get_by_text(note, exact=True)).to_be_visible()
            admin_page.get_by_role("button", name="Mark reviewed").click()
            expect(row).to_have_count(0)
            page.reload()
            expect(page.get_by_text("Request reviewed", exact=True)).to_be_visible()
            print("Verified vendor Agreement and Supply review of channel request", flush=True)
        if staff and os.getenv("VOYA_NEW_TEST_STAFF_SESSION"):
            Path(os.environ["VOYA_NEW_TEST_STAFF_SESSION"]).write_text(admin["Authorization"].removeprefix("Bearer "), encoding="utf-8")
        if os.getenv("VOYA_NEW_RESULT"):
            Path(os.environ["VOYA_NEW_RESULT"]).write_text(product_id + "\n" + day.isoformat() + ("\n09:00" if timed else ""), encoding="utf-8")
    except Exception:
        for tab in browser.contexts[-1].pages:
            print(tab.url, tab.locator("body").inner_text()[-2400:], flush=True)
        raise
