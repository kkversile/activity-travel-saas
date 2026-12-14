"""Browser verification against isolated Voya New, with the fixture Razorpay SDK."""
import json
import os
import re
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = "http://127.0.0.1:3311/voya-new"
fixture = "http://127.0.0.1:4767"
qa = json.loads(Path(os.environ["VOYA_GROWTH_QA_RESULT"]).read_text(encoding="utf-8"))
run_id = uuid4().hex[:8]

def layout(page, width, height):
    page.set_viewport_size({"width": width, "height": height})
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1")

with sync_playwright() as chromium:
    browser = chromium.chromium.launch(channel="chrome")
    vendor = browser.new_page(viewport={"width": 1440, "height": 900})
    login = vendor.request.post(base + "/api/auth/login", data={"email": "vendor@voya.demo", "password": os.environ["DEMO_PASSWORD"]})
    assert login.ok, login.status
    vendor.add_init_script("localStorage.setItem('voya-new_token', " + json.dumps(login.json()["accessToken"]) + ");")
    vendor.goto(base + "/vendor/website")
    expect(vendor.get_by_role("heading", name="My website", exact=True)).to_be_visible(timeout=15000)
    expect(vendor.get_by_role("link", name="View site")).to_have_attribute("href", re.compile(qa["siteSlug"] + "$"))
    vendor.get_by_label("Tagline").fill("QA website updated in the browser")
    vendor.get_by_role("button", name="Publish changes", exact=True).click()
    expect(vendor.get_by_text("Website published.", exact=True)).to_be_visible()
    expect(vendor.get_by_text(qa["bookingCode"], exact=True)).to_be_visible()
    layout(vendor, 390, 844)
    print("Vendor website publishing and payment history verified on desktop and mobile.", flush=True)

    guest = browser.new_page(viewport={"width": 390, "height": 844})
    def stub_charge(route):
        proof = guest.request.post(fixture + "/test/capture", data=route.request.post_data_json)
        assert proof.ok
        route.fulfill(status=200, json=proof.json())
    guest.route("**/fixture-charge", stub_charge)
    guest.route("https://checkout.razorpay.com/v1/checkout.js", lambda route: route.fulfill(
        content_type="application/javascript",
        body="""window.Razorpay = class { constructor(options) { this.options = options; } on() {} open() {
          fetch('/fixture-charge', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({order:this.options.order_id})}).then(r=>r.json()).then(this.options.handler);
        } };""",
    ))
    guest.goto(base + "/site/" + qa["siteSlug"])
    expect(guest.get_by_role("heading", name="QA Storefront", exact=True)).to_be_visible(timeout=15000)
    expect(guest.get_by_text("QA website updated in the browser")).to_be_visible()
    guest.get_by_role("button", name="Check availability").click()
    guest.get_by_label("Activity date").fill(qa["day"])
    slots = guest.get_by_label("Departure")
    expect(slots).to_be_visible()
    slots.select_option(index=1)
    if guest.get_by_label("Ticket type").count() and "ADULT" in guest.get_by_label("Ticket type").locator("option").evaluate_all("(nodes) => nodes.map(n => n.value)"):
        guest.get_by_label("Ticket type").select_option("ADULT")
    guest.get_by_label("Full name", exact=True).fill("QA Browser Checkout")
    guest.get_by_label("Age", exact=True).fill("30")
    guest.get_by_label("Email", exact=True).fill("qa-browser@example.invalid")
    guest.get_by_role("button", name="Review price and policy").click()
    expect(guest.get_by_role("heading", name="Cancellation policy")).to_be_visible()
    guest.locator('.storefront-form input[required]:visible').evaluate_all("""inputs => inputs.map(input => input.type)""")
    for item in guest.locator('.storefront-form input[required]:visible').all():
        if not item.input_value() and item.get_attribute("type") in (None, "text", "tel"):
            label = item.locator("..").inner_text().lower()
            item.fill("+919000000001" if "phone" in label or "mobile" in label else "QA Browser Checkout")
    restrictions = guest.get_by_label(re.compile("I have checked the activity"))
    if restrictions.count():
        restrictions.check()
    guest.get_by_label("I accept the cancellation policy").check()
    with guest.expect_response(lambda reply: reply.url.endswith("/checkout") and reply.request.method == "POST") as created:
        guest.get_by_role("button", name="Pay with Razorpay").click()
    order_id = created.value.json()["id"]
    expect(guest.get_by_text(re.compile(r"^Booking WB-"))).to_be_visible(timeout=20000)
    layout(guest, 390, 844)
    layout(guest, 1440, 900)
    print("Mobile guest checkout reached a confirmed booking through the Razorpay fixture.", flush=True)
    cold_context = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    managed = cold_context.new_page()
    for _ in range(45):
        emails = managed.request.get(fixture + "/test/mail", params={"order": order_id}).json()
        if emails:
            break
        expect(guest.get_by_text(re.compile(r"^Booking WB-"))).to_be_visible()
        managed.wait_for_timeout(1000)
    assert len(emails) == 1, "Expected one fixture confirmation email"
    link = next(line for line in emails[0]["text"].splitlines() if line.startswith("http"))
    assert len(urlsplit(link).fragment) == 43
    managed.goto(link)
    expect(managed.get_by_role("heading", name="Manage booking")).to_be_visible()
    expect(managed.get_by_text(guest.get_by_text(re.compile(r"^Booking WB-")).inner_text(), exact=True)).to_be_visible()
    assert managed.url == base + "/manage-booking"
    managed.reload()
    expect(managed.get_by_text("Confirmed", exact=True)).to_be_visible()
    layout(managed, 390, 844)
    layout(managed, 1440, 900)
    for _ in range(45):
        if managed.get_by_role("button", name="Download voucher").is_visible():
            break
        managed.wait_for_timeout(1000)
        managed.get_by_role("button", name="Refresh status").click()
    with managed.expect_download() as downloaded:
        managed.get_by_role("button", name="Download voucher").click()
    pdf = downloaded.value
    assert pdf.suggested_filename.endswith("-voucher.pdf")
    assert Path(pdf.path()).read_bytes().startswith(b"%PDF")
    managed.get_by_role("button", name="Review cancellation").click()
    refund_preview = managed.get_by_text(re.compile("Refund under the booking policy"))
    expect(refund_preview).to_be_visible()
    refund_number = re.sub(r"[^0-9.]", "", refund_preview.inner_text().split(":", 1)[1]).rstrip(".")
    zero_refund = float(refund_number) == 0
    managed.get_by_role("button", name="Confirm cancellation").click()
    expect(managed.get_by_text("Cancelled", exact=True)).to_be_visible(timeout=20000)
    outcome = "No refund under this policy" if zero_refund else "Refunded"
    for _ in range(50):
        if managed.get_by_text(outcome, exact=True).is_visible():
            break
        managed.wait_for_timeout(1000)
        managed.get_by_role("button", name="Refresh status").click()
    expect(managed.get_by_text(outcome, exact=True)).to_be_visible()
    expect(managed.get_by_role("button", name="Download voucher")).to_have_count(0)
    print("A fresh browser opened the email link, downloaded the voucher and verified cancellation and refund status.", flush=True)

    vendor.goto(base + "/vendor/social")
    expect(vendor.get_by_role("heading", name="Social media", exact=True)).to_be_visible(timeout=15000)
    expect(vendor.get_by_text("QA FACEBOOK", exact=True)).to_be_visible()
    expect(vendor.get_by_role("heading", name="Autopilot settings")).to_be_visible()
    expect(vendor.get_by_label("Posting time (India)")).to_be_visible()
    layout(vendor, 1440, 900)
    layout(vendor, 390, 844)
    expect(vendor.get_by_text("POSTED", exact=True).first).to_be_visible()
    vendor.get_by_role("button", name="New post draft").click()
    dialog = vendor.get_by_role("dialog", name="Edit post draft")
    caption = "QA browser draft " + run_id
    dialog.get_by_label("Caption").fill(caption)
    dialog.get_by_role("button", name="Save draft").click()
    expect(dialog).to_be_hidden()
    expect(vendor.get_by_text(caption, exact=True)).to_be_visible()
    layout(vendor, 390, 844)

    vendor.goto(base + "/vendor/help")
    expect(vendor.get_by_role("heading", name="Help & support", exact=True)).to_be_visible(timeout=15000)
    vendor.get_by_label("Booking ID (optional)").fill(qa["bookingCode"])
    subject = "QA browser request " + run_id
    vendor.get_by_label("Subject", exact=True).fill(subject)
    vendor.get_by_label("What do you need?").fill("Please review the QA website booking.")
    vendor.get_by_role("button", name="Send request").click()
    expect(vendor.get_by_role("heading", name=subject, exact=True)).to_be_visible()
    vendor.get_by_label("Reply", exact=True).fill("Additional browser verification.")
    vendor.get_by_role("button", name="Send reply").click()
    expect(vendor.get_by_text("Additional browser verification.", exact=True)).to_be_visible()
    layout(vendor, 390, 844)
    print("Social draft and support conversation verified on mobile.", flush=True)
