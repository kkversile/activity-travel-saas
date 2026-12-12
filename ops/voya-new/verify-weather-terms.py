"""Exercise weather and dated terms via browser roles and the Voya New booking API."""
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert BASE in ("http://127.0.0.1:3307/voya-new", "https://demo.dhisoft.in/voya-new")
PRODUCT_ID = sys.argv[1]
WEATHER_ONLY = len(sys.argv) > 2 and sys.argv[2] == "reschedule-only"
today = datetime.now(timezone(timedelta(hours=5, minutes=30))).date()
run_id = uuid4().hex[:8]


def connect(browser, role):
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.set_default_timeout(15000)
    password = os.environ[f"VOYA_NEW_{role.upper()}_PASSWORD"]
    auth = page.request.post(BASE + "/api/auth/login", data={"email": f"{role}@voya.demo", "password": password})
    assert auth.ok, f"Could not log in as {role} ({auth.status})"
    token = auth.json()["accessToken"]
    page.add_init_script(f"localStorage.setItem('voya-new_token', '{token}');")

    def api(method, path, body=None, status=None, headers=None):
        result = page.request.fetch(BASE + "/api" + path, method=method, data=body,
                                    headers={"Authorization": "Bearer " + token, **(headers or {})})
        if status is not None:
            assert result.status == status, (role, method, path, result.status, result.text()[:500])
        else:
            assert result.ok, (role, method, path, result.status, result.text()[:500])
        return result.json()

    return page, api


def test(browser):
    vendor, vendor_api = connect(browser, "vendor")
    agent, agent_api = connect(browser, "agent")
    admin, _ = connect(browser, "admin")
    start = today + timedelta(days=1)
    end = today + timedelta(days=20)
    inventory_path = f"/inventory?productId={PRODUCT_ID}&from={start}&to={end}"

    def inventory():
        return vendor_api("GET", inventory_path)

    prices = vendor_api("GET", f"/products/{PRODUCT_ID}/prices-availability")
    product = vendor_api("GET", f"/products/{PRODUCT_ID}")
    assert product["currentRevision"]["productName"].startswith("QA · Munnar garden walk ")
    terms_path = f"/products/{PRODUCT_ID}/special-terms"
    occupied = [row for row in vendor_api("GET", terms_path) if row["status"] in ("PENDING", "APPROVED")]
    current_options = {option["id"] for option in product["variants"] if option["revisionId"] == product["currentRevisionId"]}
    current_rates = {plan["id"]: option for option in prices["options"] for plan in option["ratePlans"]
                     if option["variantId"] in current_options and plan["code"].startswith("ACTIVITY-")
                     and any(v["status"] == "ACTIVE" for v in plan["versions"])}
    by_date = {}
    for row in inventory():
        if not (row["productName"] or "").startswith("QA · Munnar garden walk "):
            raise AssertionError("This verifier may only use the synthetic browser product")
        service_day = row["sessionDate"][:10]
        if row["sessionStatus"] == "OPEN" and row["availableCapacity"] > 0 and not any(
            term["activityFrom"][:10] <= service_day <= term["activityTo"][:10] for term in occupied
        ):
            for plan in row["sharedRatePlans"]:
                if plan["id"] in current_rates:
                    by_date.setdefault(row["sessionDate"][:10], (row, plan["id"]))
    assert len(by_date) >= 7, f"Need seven separate fixture dates, got {len(by_date)}"
    entries = list(by_date.values())
    original, special, regular, rejected_day, refund_day = entries[0:5]
    plan_id = special[1]
    option = current_rates[plan_id]
    assert all(item[1] == plan_id for item in entries[0:5])

    def booking_input(entry):
        return {"ratePlanId": entry[1], "sessionId": entry[0]["id"],
                "travellers": [{"travellerType": "ADULT", "quantity": 1}],
                "travellerDetails": [{"travellerType": "ADULT", "quantity": 1, "fullName": "QA guest", "isLead": True}],
                "bookingAnswers": {"lead_name": "QA guest", "mobile": "+919000000001", "pickup_hotel": "Main gate"}}

    def preview(entry):
        result = agent_api("POST", "/agent/bookings/preview", booking_input(entry))
        assert result["eligible"], result["gates"]
        return result

    def amount(quote):
        return Decimal(str(quote["price"]["finalAmount"]))

    def book(entry, suffix):
        quote = preview(entry)
        body = {**booking_input(entry), "customerName": "QA weather " + run_id, "customerEmail": "qa@example.invalid",
                "expectedQuoteFingerprint": quote["quoteFingerprint"], "expectedCancellationPolicyFingerprint": quote["cancellationPolicyFingerprint"],
                "expectedContextFingerprint": quote["contextFingerprint"], "cancellationPolicyAcknowledged": True, "priceChangeAcknowledged": True}
        result = agent_api("POST", "/agent/bookings", body, headers={"Idempotency-Key": f"voya-weather-{run_id}-{suffix}"})
        assert result["status"] == "CONFIRMED"
        return result

    def voucher(booking, wait=True):
        for _ in range(48 if wait else 1):
            response = agent_api("GET", f"/agent/bookings/{booking['id']}/voucher")
            if response.get("currentVoucher") or not wait:
                return response.get("currentVoucher")
            time.sleep(2)
        raise AssertionError("Voucher worker did not issue a voucher")

    def setup_request(entry, reason, model="COMMISSIONABLE"):
        vendor.get_by_role("button", name=f"Need different terms for {option['name']}?").click()
        vendor.get_by_label("Special terms model").select_option(model)
        if model == "COMMISSIONABLE":
            vendor.get_by_label("Special commission (%)").fill("12")
            vendor.get_by_label(re.compile(r"^Adult guest price")).fill("1200")
        else:
            vendor.get_by_label(re.compile(r"^Adult net rate")).fill("1000")
        vendor.get_by_label("Activity dates from").fill(entry[0]["sessionDate"][:10])
        vendor.get_by_label("Activity dates to").fill(entry[0]["sessionDate"][:10])
        vendor.get_by_label("Reason for special terms").fill(reason)
        vendor.get_by_role("button", name="Send to supply manager").click()
        request = vendor.locator(".special-terms-request").filter(has_text=reason)
        expect(request).to_contain_text("Pending approval")
        return request

    def decide(reason, decision, comment):
        admin.goto(BASE + "/admin/approvals")
        request = admin.locator(".special-terms-request").filter(has_text=reason)
        request.get_by_role("button", name="Review special terms").click()
        expect(request.get_by_role("button", name=decision + " special terms")).to_be_disabled()
        request.get_by_label("Comment for the vendor").fill(comment)
        request.get_by_role("button", name=decision + " special terms").click()
        expect(admin.get_by_text("Special terms " + ("approved." if decision == "Approve" else "rejected."), exact=True)).to_be_visible()

    def open_pricing():
        vendor.goto(BASE + f"/vendor/products/{PRODUCT_ID}/edit")
        vendor.get_by_role("navigation", name="Experience setup steps").get_by_role("button", name=re.compile("Options & pricing")).click()

    if not WEATHER_ONLY:
        normal = amount(preview(special))
        assert normal == Decimal("935")
        open_pricing()
        approved_reason = "QA festival rates " + run_id
        setup_request(special, approved_reason)
        request = next(row for row in vendor_api("GET", terms_path) if row["reason"] == approved_reason)
        assert amount(preview(special)) == normal
        vendor_api("POST", terms_path, {
            "optionId": option["variantId"], "model": "COMMISSIONABLE", "commissionPercent": "12",
            "activityFrom": request["activityFrom"][:10], "activityTo": request["activityTo"][:10],
            "rates": {"ADULT": "1400"}, "reason": "QA overlapping request",
        }, status=409)
        agent_api("POST", f"/admin/special-terms/{request['id']}/decision",
                  {"decision": "APPROVED", "comment": "Wrong role"}, status=403)
        approval_comment = "Approved the festival guest rate. QA " + run_id
        decide(approved_reason, "Approve", approval_comment)
        assert amount(preview(special)) == Decimal("1200")
        assert amount(preview(regular)) == normal
        special_booking = book(special, "special")
        assert Decimal(str(special_booking["amount"])) == Decimal("1200")
        open_pricing()
        expect(vendor.locator(".special-terms-request").filter(has_text=approved_reason)).to_contain_text(approval_comment)
        vendor.get_by_role("navigation", name="Experience setup steps").get_by_role("button", name=re.compile("Review & submit")).click()
        expect(vendor.locator(".special-terms-request").filter(has_text=approved_reason)).to_contain_text(approval_comment)
        open_pricing()
        rejected_reason = "QA rejected special rates " + run_id
        rejected = setup_request(rejected_day, rejected_reason)
        reject_comment = "Keep the standard agreement for this date."
        decide(rejected_reason, "Reject", reject_comment)
        open_pricing()
        expect(rejected).to_contain_text("Rejected")
        expect(rejected).to_contain_text(reject_comment)
        assert amount(preview(rejected_day)) == normal
        net_reason = "QA special net rate " + run_id
        setup_request(entries[5], net_reason, "NET_RATE")
        assert amount(preview(entries[5])) == normal
        decide(net_reason, "Approve", "Approved the date-specific net rate.")
        assert amount(preview(entries[5])) == Decimal("1100")
        assert amount(preview(regular)) == normal
        print("Verified vendor requests, overlap rejection, admin decisions, dated net and commission quotes and booking.", flush=True)

    def send_weather(booking):
        vendor.goto(BASE + "/vendor/bookings")
        vendor.get_by_label("Search bookings").fill(booking["publicCode"] or booking["bookingCode"])
        vendor.get_by_role("button", name="Search", exact=True).click()
        row = vendor.get_by_role("row").filter(has_text=booking["publicCode"] or booking["bookingCode"])
        row.get_by_role("button", name="Cancel service").click()
        dialog = vendor.get_by_role("dialog", name="Cancel service")
        dialog.get_by_label("Reason category").select_option("WEATHER")
        dialog.get_by_label("Supplier cancellation reason").fill("QA weather makes the original slot unsafe.")
        dialog.get_by_role("button", name="Confirm cancellation").click()
        expect(vendor.get_by_text("Weather offer sent to the booking agent.", exact=False)).to_be_visible()
        detail = agent_api("GET", f"/agent/bookings/{booking['id']}")
        assert detail["status"] == "WEATHER_RESCHEDULING"
        assert detail["cancellation"] is None
        assert detail["weatherReschedule"]["refundAllowed"] is not WEATHER_ONLY
        assert voucher(booking, wait=False) is None
        return detail["weatherReschedule"]

    def open_weather(booking):
        agent.goto(BASE + "/agent/bookings")
        agent.get_by_label("Search booking or customer").fill(booking["publicCode"] or booking["bookingCode"])
        agent.get_by_role("button", name="Search", exact=True).click()
        row = agent.get_by_role("row").filter(has_text=booking["publicCode"] or booking["bookingCode"])
        row.get_by_role("button", name="Weather options").click()
        return agent.get_by_role("region", name="Weather disruption")

    booking = book(original, "move")
    original_voucher = voucher(booking)
    offer = send_weather(booking)
    target = special if not WEATHER_ONLY else regular
    options_path = f"/agent/bookings/{booking['id']}/weather/{offer['id']}"
    assert all(row["id"] != original[0]["id"] for row in agent_api("GET", options_path)["sessions"])
    if WEATHER_ONLY:
        agent_api("POST", options_path + "/refund", status=409)
    panel = open_weather(booking)
    control = panel.get_by_label("Replacement date and time")
    expect(control.locator(f"option[value='{target[0]['id']}']")).to_be_attached()
    if WEATHER_ONLY:
        expect(panel.get_by_role("button", name="Request full refund")).to_have_count(0)
    control.select_option(target[0]["id"])
    panel.get_by_role("button", name="Confirm new date").click()
    expect(panel.get_by_role("heading", name="Rescheduled after weather disruption")).to_be_visible()
    agent_api("POST", options_path + "/reschedule", {"sessionId": target[0]["id"]})
    resolved = agent_api("GET", f"/agent/bookings/{booking['id']}")
    assert resolved["status"] == "CONFIRMED" and resolved["id"] == booking["id"]
    assert resolved["amount"] == booking["amount"] and resolved["cancellation"] is None
    assert resolved["snapshot"]["sessionSnapshot"]["sessionId"] == target[0]["id"]
    inventory_now = {row["id"]: row for row in inventory()}
    assert inventory_now[original[0]["id"]]["sessionStatus"] == "CLOSED"
    assert inventory_now[original[0]["id"]]["confirmedCapacity"] == original[0]["confirmedCapacity"]
    added = 1 if WEATHER_ONLY else 2
    assert inventory_now[target[0]["id"]]["confirmedCapacity"] == target[0]["confirmedCapacity"] + added
    replacement = voucher(booking)
    assert replacement["voucherCode"] != original_voucher["voucherCode"]
    assert replacement["version"] > original_voucher["version"]
    print("Verified original slot release, immutable booking price, idempotent replacement, and a new voucher.", flush=True)
    if WEATHER_ONLY:
        print("Verified the reschedule-only policy excludes refunds.", flush=True)
        return

    open_pricing()
    approved = vendor.locator(".special-terms-request").filter(has_text=approved_reason)
    approved.get_by_role("button", name=re.compile("Withdraw special terms")).click()
    expect(approved).to_contain_text("Withdrawn")
    assert amount(preview(special)) == normal
    assert agent_api("GET", f"/agent/bookings/{special_booking['id']}")["amount"] == special_booking["amount"]
    refund_booking = book(refund_day, "refund")
    refund_offer = send_weather(refund_booking)
    refund_panel = open_weather(refund_booking)
    refund_panel.get_by_role("button", name="Request full refund").click()
    refund_panel.get_by_role("button", name="Confirm full refund").click()
    expect(refund_panel.get_by_role("heading", name="Weather refund requested")).to_be_visible()
    refunded_path = f"/agent/bookings/{refund_booking['id']}/weather/{refund_offer['id']}"
    retry = agent_api("POST", refunded_path + "/refund")
    refund = agent_api("GET", f"/agent/bookings/{refund_booking['id']}")["cancellation"]["refund"]
    assert retry["refund"]["id"] == refund["id"]
    assert Decimal(str(refund["amount"])) == Decimal(str(refund_booking["amount"])) and refund["status"] == "PENDING"
    print("Verified special terms withdrawal preserves existing bookings and an idempotent full weather refund.", flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    test(browser)
