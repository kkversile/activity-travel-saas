"""Run with Playwright and Pillow against the isolated Voya New acceptance app."""
import io
import os
import re
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert base in ("http://127.0.0.1:3307/voya-new", "https://demo.dhisoft.in/voya-new")
password = os.environ["VOYA_NEW_VENDOR_PASSWORD"]
title = "QA · Munnar garden walk " + str(int(time.time()))
availability_mode = os.environ.get("VOYA_NEW_TEST_AVAILABILITY", "Date only")
labels = ["Basics", "Details & photos", "Options & pricing", "Availability & policies", "Review & submit"]

def test(page):
    page.set_default_timeout(12000)
    page.goto(base + "/", wait_until="domcontentloaded")
    page.get_by_role("button", name="Log in", exact=True).click()
    login=page.get_by_role("dialog",name="Welcome to Partner Hub")
    login.get_by_placeholder("Email or mobile number").fill("vendor@voya.demo")
    login.locator('input[type=password]').fill(password)
    login.locator('input[type=password]').press("Enter")
    page.wait_for_url("**/vendor/**")
    page.goto(base + "/vendor/products/new?editor=classic", wait_until="domcontentloaded")
    nav = page.get_by_role("navigation", name="Experience setup steps")
    outlet_choice = page.get_by_label("Outlet for new product")
    expect(nav.or_(outlet_choice)).to_be_visible()
    if outlet_choice.is_visible():
        outlet_choice.select_option(label="Main outlet")
        page.get_by_role("button", name="Continue to product details").click()
    expect(nav.locator("button")).to_have_count(5)
    def active(label):
        expect(nav.locator('[aria-current=step]')).to_contain_text(label)
        print("Verified " + label, flush=True)
    def next_step():
        page.get_by_role("button", name="Next →").click()
    def field(label):
        return page.get_by_label(re.compile("^" + re.escape(label))).first

    active(labels[0])
    page.get_by_role("button", name=re.compile("^Guided tour")).click()
    field("Product title").fill(title)
    category = field("Category")
    expect(category.locator("option").nth(1)).to_be_attached()
    category.select_option(index=1)
    for name, value in [("Country", "India"), ("State / region", "Kerala"), ("Destination city", "Munnar")]:
        field(name).fill(value)
        page.get_by_role("option", name=value, exact=True).click()
    next_step()
    expect(page.get_by_text("Choose one to three sub-categories.",exact=True).first).to_be_visible()
    category.locator("xpath=../..").locator(".product-tag").first.click()
    page.get_by_role("button", name="Save draft", exact=True).first.click()
    page.wait_for_url("**/edit*")
    page.reload(wait_until="domcontentloaded")
    expect(field("Product title")).to_have_value(title)
    next_step()
    active(labels[1])
    page.get_by_role("button", name="No, single location", exact=True).click()
    for name, value in [("Short summary", "A guided walk through the tea garden."), ("Highlights", "Tea terraces, Garden paths, Hill views"), ("What's included", "Guide"), ("What's not included", "Meals"), ("Pickup / meeting point", "Garden main gate"), ("Full description", "Follow the garden paths with a guide and visit three tea terraces. The guide explains how tea is grown, picked and prepared before you return to the gate.")]:
        field(name).fill(value)
    if os.environ.get("VOYA_NEW_TEST_ELIGIBILITY"):
        page.get_by_role("button", name=re.compile("Add age & health limits")).click()
        for label, value in [("Minimum age", "8"), ("Maximum age", "70"), ("Minimum weight", "20"), ("Maximum weight", "110"), ("Minimum height", "110")]:
            field(label).fill(value)
        field("Fitness level").select_option("Moderate")
        page.get_by_label("Guests must know how to swim").check()
        page.get_by_role("button", name="Pregnancy", exact=True).click()
    field("Latitude").fill("10.0889")
    field("Longitude").fill("77.0595")
    page.get_by_role("button",name="Confirm meeting pin",exact=True).click()
    fixture = Path(__file__).resolve().parents[2] / "activity-saas-frontend/src/assets/partner-experiences/munnar-jpg.jpg"
    image = Image.open(fixture).convert("RGB").resize((1800,1200))
    data = io.BytesIO()
    image.save(data, format="PNG")
    page.locator('.media-entry input[type=file]').set_input_files({"name":"acceptance-fixture.png","mimeType":"image/png","buffer":data.getvalue()})
    page.locator(".media-entry").get_by_label("Description").fill("Munnar tea plantations · Ingo Mehling, CC BY-SA 4.0 · Wikimedia Commons · resized for QA")
    page.get_by_role("button", name="Upload image", exact=True).click()
    expect(page.locator(".media-preview-card")).to_have_count(1)
    expect(field("Short summary")).to_have_value("A guided walk through the tea garden.")
    next_step()
    active(labels[2])
    expect(field("Option code")).to_have_value("OPT-1")
    field("Option name").fill("Garden walk")
    field("Duration unit").select_option("Hours")
    page.get_by_label("Duration *", exact=True).fill("2")
    page.get_by_role("button", name="Add option", exact=True).click()
    price = field("Garden walk adult or base price")
    price.fill("850")
    next_step()
    active(labels[3])
    def set_availability():
        page.get_by_role("button", name=re.compile("^" + re.escape(availability_mode))).click()
        if availability_mode == "Open-dated":
            expect(field("Valid days from purchase")).to_have_value("90")
        elif availability_mode == "Date + time slot":
            field("Create time slots").select_option("interval")
            field("First start").fill("21:30")
            field("Last start").fill("23:30")
            field("Interval in minutes").fill("60")
            page.get_by_role("button", name="Preview generated slots").click()
            expect(field("Slot 3 start")).to_have_value("23:30")
    set_availability()
    field("Default capacity").fill("12")
    page.get_by_role("button", name="Moderate", exact=True).click()
    field("Rule 2 cutoff").fill("2")
    next_step()
    expect(page.get_by_text("Cancellation thresholds must be unique.",exact=False).first).to_be_visible()
    field("Rule 2 cutoff").fill("1")
    field("If you cancel because of weather").select_option(os.environ.get("VOYA_NEW_TEST_WEATHER_POLICY", "FULL_REFUND"))
    next_step()
    active(labels[4])
    expect(page.get_by_role("button",name="Submit for QC")).to_be_disabled()
    field("Fulfilment mode").select_option("AUTO")
    field("Operations contact").fill("Demo guide")
    field("Operations phone").fill("+919000000001")
    field("Operations email").fill("guide@example.invalid")
    provision = page.locator(".review-fulfilment-details")
    provision.get_by_label("Phone",exact=True).fill("+919000000002")
    page.get_by_role("button", name="Save fulfilment").click()
    page.get_by_text("Fulfilment configured", exact=True).wait_for(state="attached")
    nav.get_by_role("button", name=re.compile("Options & pricing")).click()
    expect(price).to_have_value("850")
    nav.get_by_role("button", name=re.compile("Review & submit")).click()
    expect(page.get_by_role("button",name="Submit for QC")).to_be_enabled()
    page.get_by_role("button", name="Submit for QC").click()
    expect(page.locator(".experience-readonly-banner")).to_contain_text("Under review")
    print("Submitted product " + page.url.split("/edit")[0].split("/")[-1],flush=True)
    if os.environ.get("VOYA_NEW_TEST_AVAILABILITY"):
        return page.url.split("/edit")[0].split("/")[-1]
    # QC returns the first revision. The supplier works from the returned draft in the browser.
    product_id = page.url.split("/edit")[0].split("/")[-1]
    vendor_headers = {"Authorization":"Bearer "+page.evaluate("localStorage.getItem('voya-new_token')")}
    product = page.request.get(base+"/api/products/"+product_id,headers=vendor_headers).json()
    revision = next(item for item in product["revisions"] if item["status"]=="UNDER_REVIEW")
    auth = page.request.post(base+"/api/auth/login",data={"email":"admin@voya.demo","password":os.environ["VOYA_NEW_ADMIN_PASSWORD"]})
    assert auth.ok
    review = page.request.post(base+"/api/admin/product-revisions/"+revision["id"]+"/reject",headers={"Authorization":"Bearer "+auth.json()["accessToken"]},data={"reason":"Specify the main garden gate in the listing."})
    assert review.ok
    page.reload(wait_until="domcontentloaded")
    page.get_by_text("Specify the main garden gate in the listing.",exact=False).first.wait_for()
    page.get_by_role("button",name="Create corrected draft").click()
    expect(page.locator(".experience-readonly-banner")).to_have_count(0)
    nav.get_by_role("button",name=re.compile("Details & photos")).click()
    field("Short summary").fill("Meet your guide at the main garden gate.")
    next_step()
    expect(price).to_have_value("850")
    nav.get_by_role("button",name=re.compile("Availability & policies")).click()
    page.get_by_role("button",name=re.compile("^Date only")).click()
    expect(field("Rule 1 refund")).to_have_value("100")
    expect(field("Rule 2 refund")).to_have_value("50")
    field("Date-level cutoff reference").fill("23:59")
    next_step()
    active(labels[4])
    page.get_by_role("button", name="Submit for QC").click()
    expect(page.locator(".experience-readonly-banner")).to_contain_text("Under review")
    print("Verified vendor correction and resubmission in the browser",flush=True)
    for width in (1024,768,390):
        page.set_viewport_size({"width":width,"height":900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2"), "Horizontal overflow at " + str(width)
    return page.url.split("/edit")[0].split("/")[-1]

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width":1440,"height":1000})
    page.on("pageerror",lambda err:print("Browser error:",str(err)[:200],flush=True))
    page.on("response",lambda r: print("Request failed",r.status,r.url.split("?")[0],flush=True) if r.status >= 400 and base+"/api/" in r.url else None)
    try:
        product_id=test(page)
        if os.environ.get("VOYA_NEW_RESULT"):
            Path(os.environ["VOYA_NEW_RESULT"]).write_text(product_id)
    except Exception:
        print("Page:",page.url,flush=True)
        print(page.locator("body").inner_text()[-1600:],flush=True)
        print(page.locator(".alert.error, .field-error, .media-local-error").all_inner_texts(),flush=True)
        raise
