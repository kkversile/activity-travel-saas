"""Exercise both Nginx configs and a vendor session through two isolated releases."""
import argparse
from contextlib import contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright


OPS = Path(__file__).resolve().parent
WEB = OPS.parents[1] / "activity-saas-frontend"
NO_STORE = "no-cache, no-store, must-revalidate"
IMMUTABLE = "public, max-age=31536000, immutable"


def release_id(dist):
    release = (dist / "release.txt").read_text().strip()
    assert re.fullmatch("[0-9a-f]{40}", release)
    assert f'name="voya-release" content="{release}"' in (dist / "index.html").read_text(encoding="utf-8")
    return release


def publish(dist, target):
    shutil.copytree(dist, target, dirs_exist_ok=True, ignore=shutil.ignore_patterns("index.html", "release.txt"))
    for name in ("index.html", "release.txt"):
        staged = target / (name + ".next")
        shutil.copyfile(dist / name, staged)
        staged.replace(target / name)


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def response(port, path, request_headers=None):
    conn = HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", path, headers=request_headers or {})
        result = conn.getresponse()
        return result.status, {key.lower(): result.getheader(key) for key, _ in result.getheaders()}, result.read()
    finally:
        conn.close()


@contextmanager
def isolated_nginx(args, root, standalone=False):
    target = root / "web"
    target.mkdir()
    port = (args.port or free_port()) if not standalone else free_port()
    if standalone:
        config = (WEB / "nginx.conf").read_text()
        config = config.replace("listen 80;", f"listen 127.0.0.1:{port};")
        config = config.replace("/usr/share/nginx/html", f'"{target.as_posix()}"')
        config = config.replace("http://api:4007", f"http://127.0.0.1:{args.api_port}")
        config = config.replace("index index.html;", 'index index.html;\nadd_header X-Content-Type-Options nosniff always;')
    else:
        cache = (OPS / "nginx-frontend-cache.conf").read_text()
        locations = (OPS / "nginx-locations.conf").read_text()
        locations = locations.replace("/srv/voya-new/web", f'"{target.as_posix()}"')
        locations = locations.replace("127.0.0.1:4417", f"127.0.0.1:{args.api_port}")
        config = f'{cache}\nserver {{ listen 127.0.0.1:{port}; add_header X-Content-Type-Options nosniff always;\n{locations}\n}}'
        (target / "voya-old").mkdir()
        (target / "voya-old/index.html").write_text("legacy frontend", encoding="utf-8")
        (target / "voya-new/assets").mkdir(parents=True)
        (target / "voya-new/assets/old.js").write_text("// legacy asset", encoding="utf-8")
    (root / "logs").mkdir()
    temp_paths = "\n".join(f'{kind}_temp_path "{root.as_posix()}/{kind}";' for kind in (
        "client_body", "proxy", "fastcgi", "scgi", "uwsgi",
    ))
    (root / "nginx.conf").write_text(
        f'daemon off;\npid "{root.as_posix()}/nginx.pid";\nevents {{}}\nhttp {{ access_log off;\n{temp_paths}\n'
        "types { text/html html; text/css css; application/wasm wasm; "
        "application/javascript js mjs; text/plain txt; }\n" + config + "\n}\n",
        encoding="utf-8",
    )
    nginx = [str(args.nginx.resolve()), "-p", f"{root.as_posix()}/", "-c", "nginx.conf", "-e", "stderr"]
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    checked = subprocess.run([*nginx, "-t"], cwd=root, capture_output=True, text=True, creationflags=flags)
    print(checked.stderr, end="", flush=True)
    checked.check_returncode()
    server = subprocess.Popen(nginx, cwd=root, creationflags=flags)
    try:
        for _ in range(100):
            try:
                response(port, "/")
                break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError("Nginx stopped during startup")
                time.sleep(0.05)
        else:
            raise RuntimeError(f"Nginx did not start on loopback port {port}")
        yield port, (target if standalone else target / "voya")
    finally:
        subprocess.run([*nginx, "-s", "quit"], cwd=root, check=False, creationflags=flags)
        server.wait(timeout=15)


def verify_cache(port, api_port, dist, base):
    def check(path, status, cache, kind=None):
        code, headers, body = response(port, path)
        assert code == status, (path, code, status)
        assert headers.get("cache-control") == cache, (path, headers.get("cache-control"), cache)
        if kind:
            assert headers["content-type"].startswith(kind), (path, headers)
        assert {value.strip() for value in headers["x-content-type-options"].split(",")} == {"nosniff"}, (path, headers)
        return body

    check(base, 200, NO_STORE, "text/html")
    for deep in ("vendor/products", "admin/dashboard", "agent/dashboard"):
        assert check(base + deep + "?outlet=test", 200, NO_STORE, "text/html") == check(base, 200, NO_STORE)
    assert check(base + "release.txt?check=1", 200, NO_STORE, "text/plain").decode().strip() == release_id(dist)
    manifest = json.loads((dist / ".vite/manifest.json").read_text(encoding="utf-8"))
    entry = next(item for item in manifest.values() if item.get("isEntry"))
    check(base + entry["file"], 200, IMMUTABLE, "application/javascript")
    for style in entry["css"]:
        check(base + style, 200, IMMUTABLE, "text/css")
    for decoder in (dist / "assets").glob("libheif-*.wasm"):
        check(base + "assets/" + decoder.name, 200, IMMUTABLE, "application/wasm")
    check(base + "assets/missing-ABCDEF12.js", 404, None)
    check(base + "missing.css", 404, None)
    ready_cache = response(api_port, "/api/health/ready")[1].get("cache-control")
    missing_cache = response(api_port, "/api/missing.html")[1].get("cache-control")
    check(base + "api/health/ready", 200, ready_cache, "application/json")
    check(base + "api/missing.html", 404, missing_cache, "application/json")
    if base == "/voya/":
        status, headers, _ = response(port, "/voya-new/vendor/products?outlet=test")
        assert status == 302 and headers["location"].endswith("/voya/vendor/products?outlet=test")
        check("/voya-new/api/health/ready", 200, ready_cache, "application/json")
        check("/voya-new/assets/old.js", 200, None, "application/javascript")
        assert response(port, "/voya-old/vendor/products")[2] == b"legacy frontend"
        assert response(port, "/voya-old/vendor/products")[1]["cache-control"] == "no-cache"


def verify_missing_marker(port, dist, target, base):
    (target / "release.txt").unlink()
    status, headers, body = response(port, base + "release.txt")
    assert status == 404 and headers.get("cache-control") == NO_STORE and b"voya-release" not in body
    publish(dist, target)


def verify_heic_preview(page, fixture):
    page.get_by_role("button", name=re.compile(r"Details & photos")).click()
    page.get_by_role("checkbox", name="Preview and crop before uploading").check()
    page.locator('input[aria-label="Photo files"]').set_input_files([
        {"name": fixture.name, "mimeType": "image/heic", "buffer": fixture.read_bytes()},
        {"name": "invalid.heic", "mimeType": "image/heic", "buffer": b"invalid photo"},
    ])
    preview = page.get_by_role("group", name=fixture.with_suffix(".jpg").name)
    expect(preview.get_by_role("img", name="Photo preview")).to_be_visible(timeout=25000)
    assert preview.get_by_role("img", name="Photo preview").evaluate("(img) => img.decode().then(() => img.naturalWidth)") > 0
    preview.get_by_role("button", name="Crop", exact=True).click()
    expect(preview.get_by_role("button", name="Crop & upload")).to_be_enabled()
    invalid = page.get_by_role("button", name="Dismiss upload error for invalid.heic")
    expect(invalid).to_be_visible()
    invalid.click()
    preview.get_by_role("button", name="Dismiss", exact=True).click()


def verify_browser(browser, device, name, args, port, target):
    publish(args.a, target)
    a, b = release_id(args.a), release_id(args.b)
    base = f"http://127.0.0.1:{port}/voya/"
    context = browser.new_context(**device)
    try:
        page = context.new_page()
        page.set_default_timeout(15000)
        if name == "desktop Chrome":
            page.clock.install()
        page.goto(base)
        page.get_by_role("button", name="Log in", exact=True).click()
        dialog = page.get_by_role("dialog", name="Welcome to Partner Hub")
        dialog.get_by_placeholder("Email or mobile number").fill(os.getenv("VOYA_UPDATE_VENDOR_EMAIL", "vendor@voya.demo"))
        dialog.locator("input[type=password]").fill(os.environ["VOYA_UPDATE_VENDOR_PASSWORD"])
        dialog.locator("input[type=password]").press("Enter")
        page.wait_for_url("**/vendor/**")
        query = {"update-test": "1"}
        if args.outlet:
            query["outletId"] = args.outlet
        product_url = base + f"api/products/{args.product}"
        with page.expect_response(lambda result: result.request.method == "GET" and result.url.split("?")[0] == product_url) as loaded:
            page.goto(base + f"vendor/products/{args.product}/edit?" + urlencode(query) + "#qa")
        assert loaded.value.ok, "The QA product could not be loaded"
        product = loaded.value.json()
        assert product["status"] == "DRAFT", "Use an unpublished QA draft"
        assert all(revision["status"] not in ("PUBLISHED", "UNDER_REVIEW") for revision in product["revisions"])
        title = page.get_by_label(re.compile(r"^(Product|Activity) title"))
        expect(title).to_be_visible()
        expect(page.locator(".partner-product-builder-header").get_by_text("Draft", exact=True)).to_be_visible()
        outlet = page.get_by_role("combobox", name="Current outlet")
        if args.outlet:
            expect(outlet).to_have_value(args.outlet)
        original_title = title.input_value()
        assert original_title.startswith("QA "), "Use a dedicated unpublished QA draft"
        url = page.url
        banner = page.get_by_role("region", name="Application update")
        refresh = banner.get_by_role("button", name="Refresh now")
        meta = page.locator('meta[name="voya-release"]')
        expect(meta).to_have_attribute("content", a)
        expect(banner).to_have_count(0)
        page.evaluate("sessionStorage.setItem('update-acceptance', 'keep')")
        session = page.evaluate("localStorage.getItem('voya.portal.session')")
        assert session
        title.fill(original_title + " unsaved")

        publish(args.b, target)
        if name == "desktop Chrome":
            page.clock.fast_forward(61_000)
        else:
            page.wait_for_timeout(550)
            page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
        expect(banner).to_be_visible()
        expect(refresh).to_be_disabled()
        expect(title).to_have_value(original_title + " unsaved")
        expect(meta).to_have_attribute("content", a)

        title.fill(original_title)
        page.get_by_role("button", name="Save draft", exact=True).first.click()
        expect(refresh).to_be_enabled()
        refresh.click()
        expect(meta).to_have_attribute("content", b)
        expect(title).to_have_value(original_title)
        if args.outlet:
            expect(outlet).to_have_value(args.outlet)
        expect(banner).to_have_count(0)
        assert page.url == url
        assert page.evaluate("localStorage.getItem('voya.portal.session')") == session
        assert page.evaluate("sessionStorage.getItem('update-acceptance')") == "keep"

        publish(args.a, target)
        page.wait_for_timeout(550)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(refresh).to_be_enabled()
        refresh.click()
        expect(meta).to_have_attribute("content", a)
        expect(title).to_have_value(original_title)
        expect(banner).to_have_count(0)
        assert page.url == url
        assert page.evaluate("localStorage.getItem('voya.portal.session')") == session
        print(f"PASS {name}: A -> B -> A, protected draft, retained route and session", flush=True)
        if args.heic:
            verify_heic_preview(page, args.heic)
            print(f"PASS {name}: HEIC preview, crop controls and invalid-file handling", flush=True)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--nginx", required=True, type=Path)
    parser.add_argument("--a", required=True, type=Path)
    parser.add_argument("--b", required=True, type=Path)
    parser.add_argument("--standalone", required=True, type=Path)
    parser.add_argument("--api-port", required=True, type=int)
    parser.add_argument("--product")
    parser.add_argument("--outlet", help="optional outlet assigned to the local draft")
    parser.add_argument("--heic", type=Path, help="optional HEIC fixture for a preview-only regression check")
    parser.add_argument("--port", type=int)
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--webkit", action="store_true")
    args = parser.parse_args()
    if not args.serve and not re.fullmatch(r"[0-9a-f-]{36}", args.product or ""):
        parser.error("--product must identify an unpublished local QA draft")
    assert release_id(args.a) != release_id(args.b), "Supply two distinct builds"
    with TemporaryDirectory(prefix="voya-update-") as root:
        hosted = Path(root).resolve() / "hosted"
        standalone = Path(root).resolve() / "standalone"
        hosted.mkdir()
        standalone.mkdir()
        with isolated_nginx(args, standalone, standalone=True) as (port, target):
            publish(args.standalone, target)
            verify_cache(port, args.api_port, args.standalone, "/")
            verify_missing_marker(port, args.standalone, target, "/")
            print("PASS standalone Nginx policies", flush=True)
        with isolated_nginx(args, hosted) as (port, target):
            publish(args.a, target)
            verify_cache(port, args.api_port, args.a, "/voya/")
            verify_missing_marker(port, args.a, target, "/voya/")
            print("PASS hosted Nginx policies and compatibility routes", flush=True)
            if args.serve:
                print(f"http://127.0.0.1:{port}/voya/", flush=True)
                try:
                    while True:
                        time.sleep(1)
                except KeyboardInterrupt:
                    return
            with sync_playwright() as playwright:
                chrome = playwright.chromium.launch(channel="chrome")
                verify_browser(chrome, {"viewport": {"width": 1360, "height": 900}}, "desktop Chrome", args, port, target)
                verify_browser(chrome, playwright.devices["Pixel 7"], "Android Chrome emulation", args, port, target)
                safari = playwright.webkit.launch() if args.webkit else chrome
                label = "iPhone WebKit emulation" if args.webkit else "iPhone emulation in Chrome"
                verify_browser(safari, playwright.devices["iPhone 13"], label, args, port, target)


if __name__ == "__main__":
    main()
