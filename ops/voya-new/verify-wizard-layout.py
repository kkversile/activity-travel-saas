"""Check the Voya New product editor layout on a published QA product."""
import os
import uuid

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("VOYA_NEW_URL", "http://127.0.0.1:3307/voya-new").rstrip("/")
assert BASE in ("http://127.0.0.1:3307/voya-new", "https://demo.dhisoft.in/voya-new")
PRODUCT_ID = str(uuid.UUID(os.environ["VOYA_NEW_QA_PRODUCT_ID"]))
LABELS = ["Basics", "Details & photos", "Options & pricing", "Availability & policies", "Review & submit"]

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    auth = page.request.post(BASE + "/api/auth/login", data={
        "email": "vendor@voya.demo", "password": os.environ["VOYA_NEW_VENDOR_PASSWORD"],
    })
    assert auth.ok
    page.add_init_script("localStorage.setItem('voya-new_token', " + repr(auth.json()["accessToken"]) + ");")
    page.goto(BASE + "/vendor/products/" + PRODUCT_ID + "/edit", wait_until="domcontentloaded")
    expect(page.get_by_role("heading", level=1)).to_contain_text("QA · Munnar garden walk")
    nav = page.get_by_role("navigation", name="Experience setup steps")
    steps = nav.get_by_role("button")
    preview = page.get_by_role("complementary", name="Your experience preview")
    expect(steps).to_have_count(5)
    expect(preview).to_be_visible()

    def layout():
        return page.evaluate("""() => {
          const nav = document.querySelector('[aria-label="Experience setup steps"]');
          const form = document.querySelector('.experience-wizard-content').getBoundingClientRect();
          const preview = document.querySelector('#experience-listing-preview').getBoundingClientRect();
          const column = document.querySelector('.single-product-preview').getBoundingClientRect();
          const readiness = document.querySelector('.single-product-preview .experience-score-card').getBoundingClientRect();
          const buttons = Array.from(nav.querySelectorAll('button'), button => button.getBoundingClientRect());
          return {
            form: { x: form.x, y: form.y, bottom: form.bottom, right: form.right },
            preview: { x: preview.x, y: preview.y, width: preview.width, bottom: preview.bottom },
            previewColumnWidth: column.width, readinessTop: readiness.top,
            starts: buttons.map(button => button.x), tops: buttons.map(button => button.y),
            navBottom: nav.getBoundingClientRect().bottom,
            navWidth: nav.clientWidth, navScrollWidth: nav.scrollWidth,
            viewport: document.documentElement.clientWidth, pageWidth: document.documentElement.scrollWidth,
          };
        }""")

    for width in (1920, 1440, 1280):
        page.set_viewport_size({"width": width, "height": 900})
        for index, label in enumerate(LABELS, 1):
            step = nav.get_by_role("button", name=f"{index}. {label}", exact=True)
            step.click()
            expect(step).to_have_attribute("aria-current", "step")
            geometry = layout()
            assert len(set(geometry["tops"])) == 1, geometry
            assert geometry["starts"] == sorted(set(geometry["starts"])), geometry
            assert geometry["navBottom"] <= geometry["form"]["y"], geometry
            assert geometry["preview"]["x"] > geometry["form"]["right"], geometry
            assert abs(geometry["preview"]["width"] - geometry["previewColumnWidth"]) < 1, geometry
            assert geometry["preview"]["bottom"] <= geometry["readinessTop"], geometry
            assert geometry["pageWidth"] <= geometry["viewport"] + 2, geometry
        print(f"Desktop {width}px: all five steps in a row above the form, preview to the right.", flush=True)

    page.get_by_role("button", name="Hide preview", exact=True).click()
    expect(preview).to_have_count(0)
    page.get_by_role("button", name="Preview listing", exact=True).click()
    expect(preview).to_be_visible()

    for width in (768, 390, 320):
        page.set_viewport_size({"width": width, "height": 850})
        for index in (1, 5):
            steps.nth(index - 1).click()
            expect(steps.nth(index - 1)).to_have_attribute("aria-current", "step")
            geometry = layout()
            assert len(set(geometry["tops"])) == 1, geometry
            assert geometry["preview"]["y"] >= geometry["form"]["bottom"], geometry
            assert abs(geometry["preview"]["width"] - geometry["previewColumnWidth"]) < 1, geometry
            assert geometry["preview"]["bottom"] <= geometry["readinessTop"], geometry
            assert geometry["pageWidth"] <= geometry["viewport"] + 2, geometry
            if width <= 390:
                assert geometry["navScrollWidth"] <= geometry["navWidth"] + 1, geometry
        expect(page.get_by_role("combobox", name="Go to activity section")).to_have_count(0)
        page.get_by_role("button", name="Preview listing", exact=True).click()
        expect(preview).to_be_focused()
        print(f"Mobile {width}px: horizontal steps and preview below the form.", flush=True)
