import os
import re
import subprocess
import sys
import unittest
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace

from app.main import templates


class NavigationParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.section = None
        self.links = {"header": [], "more": [], "footer": []}
        self.current_link = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div" and attrs.get("class") == "header-links":
            self.section = "header"
        elif tag == "nav" and attrs.get("class") == "header-more-menu":
            self.section = "more"
        elif tag == "footer":
            self.section = "footer"
        elif tag == "a" and self.section:
            attrs["label"] = ""
            self.links[self.section].append(attrs)
            self.current_link = attrs

    def handle_data(self, data):
        if self.current_link is not None:
            self.current_link["label"] += data

    def handle_endtag(self, tag):
        if tag == "a":
            self.current_link = None
        if (tag, self.section) in {
            ("div", "header"),
            ("nav", "more"),
            ("footer", "footer"),
        }:
            self.section = None


class NavigationTests(unittest.TestCase):
    def test_starry_background_has_opaque_content_surfaces(self):
        css = (Path(__file__).resolve().parents[1] / "static/css/style.css").read_text(
            encoding="utf-8"
        )
        css = re.sub(r"/\*.*?\*/", "", css, flags=re.DOTALL)

        def declarations(selector):
            for match in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
                if selector in (part.strip() for part in match.group(1).split(",")):
                    return match.group(2)
            self.fail(f"Missing style for {selector}")

        for selector in (".results-table", ".about-section"):
            with self.subTest(selector=selector):
                self.assertRegex(
                    declarations(selector), r"background(?:-color)?:\s*var\(--surface\)"
                )

        for result, activity in (
            (".results-table", ".stats-table"),
            (".results-table th", ".stats-table th"),
            (".results-table td", ".stats-table td"),
        ):
            with self.subTest(result=result, activity=activity):
                self.assertEqual(declarations(result), declarations(activity))
        self.assertRegex(declarations(".results-table"), r"border-radius:\s*\.5rem")

        for medal in ("gold", "silver", "bronze"):
            with self.subTest(medal=medal):
                original = declarations(f".trophy-{medal}")
                tint = re.search(r"background:\s*(rgba\([^)]*\))", original).group(1)
                starry = declarations(f".starry-bg .trophy-{medal}")
                self.assertIn(f"linear-gradient({tint}, {tint}), var(--bg)", starry)

    def test_page_headings_use_shared_style(self):
        class HeadingParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.classes = None

            def handle_starttag(self, tag, attrs):
                if tag == "h1" and self.classes is None:
                    self.classes = dict(attrs).get("class", "").split()

        pages = (
            "activity.html",
            "races-table.html",
            "cafe-saturday.html",
            "creators.html",
            "today.html",
            "about.html",
            "community.html",
            "alphas.html",
            "hubs.html",
        )
        for page in pages:
            with self.subTest(page=page):
                html = templates.env.get_template(page).render(
                    request=SimpleNamespace(state=SimpleNamespace(csp_nonce="test-nonce")),
                    v="test",
                    favourites_flag=False,
                    favourites_enabled_for=[],
                    powerplay_flag=False,
                    powerplay_enabled_for=[],
                    alpha_time_trials_enabled=False,
                    alpha_time_trials_enabled_for=[],
                    hubs=[],
                )
                parser = HeadingParser()
                parser.feed(html)
                self.assertIn("page-title", parser.classes)

    def test_fairy_lights_and_starry_background_are_independent(self):
        script = """
import asyncio
import httpx
from app.main import app

async def check():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        for path in ("/", "/about"):
            response = await client.get(path)
            assert response.status_code == 200
            assert ('class="fairy-lights" aria-hidden="true"' in response.text) == EXPECTED_XMAS
            assert ("site-header--xmas" in response.text) == EXPECTED_XMAS
            assert ('<body class="starry-bg">' in response.text) == EXPECTED_STARRY
        if EXPECTED_XMAS:
            response = await client.get("/static/fairy-lights.svg")
            assert response.status_code == 200
            assert response.headers["content-type"].startswith("image/svg+xml")

asyncio.run(check())
"""
        cases = (
            (None, None, False, False),
            ("false", "false", False, False),
            ("true", "false", True, False),
            ("false", "true", False, True),
            ("true", "true", True, True),
            ("1", " YES ", True, True),
        )
        for xmas, starry, xmas_enabled, starry_enabled in cases:
            with self.subTest(xmas=xmas, starry_bg=starry):
                env = os.environ.copy()
                env.pop("XMAS", None)
                env.pop("STARRY_BG", None)
                if xmas is not None:
                    env["XMAS"] = xmas
                if starry is not None:
                    env["STARRY_BG"] = starry
                subprocess.run(
                    [
                        sys.executable,
                        "-c",
                        script.replace("EXPECTED_XMAS", str(xmas_enabled)).replace(
                            "EXPECTED_STARRY", str(starry_enabled)
                        ),
                    ],
                    env=env,
                    check=True,
                    capture_output=True,
                    text=True,
                )

    def test_more_menu_contains_sorted_footer_and_menu_only_links(self):
        for enabled in (False, True):
            with self.subTest(alpha_time_trials_available=enabled):
                html = templates.env.get_template("base.html").render(
                    v="test",
                    alpha_time_trials_available=enabled,
                    request=SimpleNamespace(state=SimpleNamespace(csp_nonce="test-nonce")),
                )
                parser = NavigationParser()
                parser.feed(html)
                header = {link["href"] for link in parser.links["header"]}
                footer = parser.links["footer"]
                more = [link["href"] for link in parser.links["more"]]
                feedback = next(link for link in footer if link["label"] == "Feedback & bugs")
                menu_only = [
                    {"href": "/best-races", "label": "Your Best Races"},
                    {"href": "/active-racers", "label": "Active Racers"},
                    {"href": "/guide", "label": "Racing Guide"},
                    {"href": "/community", "label": "Community"},
                    {"href": "/challenges", "label": "Challenges"},
                    {"href": "/today", "label": "Race Picker"},
                    {"href": "/thefts", "label": "Thefts"},
                    {"href": "/creators", "label": "Creators"},
                    {"href": "/cafe-saturday", "label": "Cafe Sat"},
                    {"href": "/hubs", "label": "Hubs"},
                ]

                expected = sorted(
                    (
                        link
                        for link in footer + menu_only
                        if link["href"] not in {"/", feedback["href"]}
                        and link["href"] not in header
                    ),
                    key=lambda link: link["label"].casefold(),
                )
                self.assertEqual(more, [link["href"] for link in expected])
                self.assertNotIn(feedback["href"], more)
                self.assertTrue(
                    all(link["href"] not in {item["href"] for item in footer} for link in menu_only)
                )
                self.assertEqual("/alphas" in more, enabled)
                self.assertNotIn("/", more)
                self.assertIn("/challenges", more)
                self.assertIn("/creators", more)
                for url in ("/today", "/cafe-saturday", "/thefts"):
                    self.assertNotIn(url, header)
                    self.assertIn(url, more)
                self.assertEqual(feedback["target"], "_blank")
                self.assertEqual(feedback["rel"], "noopener")
