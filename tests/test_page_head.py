"""What search engines and link previews read about the hosted page (site/, at https://ledger.gladiatorbench.com/):
the head's tags, the structured data, robots.txt and sitemap.xml. The page's answers are checked by site/check.cjs."""

import json
import re
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent / "site"
HOME = "https://ledger.gladiatorbench.com/"


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta, self.canonical, self.data, self._in_data = {}, None, [], False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and (attrs.get("name") or attrs.get("property")):
            self.meta[attrs.get("name") or attrs["property"]] = attrs.get("content") or ""
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical = attrs.get("href")
        if tag == "script" and attrs.get("type") == "application/ld+json":
            self.data.append("")
            self._in_data = True

    def handle_endtag(self, tag):
        if tag == "script":
            self._in_data = False

    def handle_data(self, data):
        if self._in_data:
            self.data[-1] += data


def head() -> Head:
    page = Head()
    page.feed((SITE / "index.html").read_text(encoding="utf-8"))
    return page


def test_the_page_has_one_address_in_search_whatever_follows_the_question_mark():
    # an invitation link, ?record= and ?runner= are all this one page
    assert head().canonical == HOME
    assert head().meta["og:url"] == HOME


def test_a_shared_link_shows_the_name_a_description_and_the_pages_own_picture():
    meta = head().meta
    title = (SITE / "index.html").read_text(encoding="utf-8").split("<title>")[1].split("</title>")[0]
    assert title == "Ledger · Gladiator Bench"  # design/DESIGN.md in gladiator-core, "The name"
    assert meta["og:title"] == meta["twitter:title"] == title
    assert meta["og:site_name"] == "Gladiator Bench"
    assert 60 < len(meta["description"]) <= 155  # a search result shows it whole
    assert meta["og:description"] == meta["twitter:description"] == meta["description"]
    assert meta["twitter:card"] == "summary_large_image"
    for name in ("og:image", "twitter:image"):
        assert meta[name] == HOME + "img/share.jpg", name
    picture = SITE / "img" / "share.jpg"
    assert picture.is_file() and picture.stat().st_size < 250_000
    assert (meta["og:image:width"], meta["og:image:height"]) == ("1200", "630") and meta["og:image:alt"]


def test_the_structured_data_is_well_formed_and_names_only_the_projects_own_addresses():
    data = head().data
    assert len(data) == 1
    thing = json.loads(data[0])
    assert thing["@context"] == "https://schema.org" and thing["@type"] == "WebApplication"
    assert thing["url"] == HOME
    # a part named by its own name, inside the site (gladiator-core design/DESIGN.md, "The name")
    assert thing["name"] == "Ledger" and thing["isPartOf"]["name"] == "Gladiator Bench"
    own = (HOME, "https://gladiatorbench.com/", "https://github.com/Loothore907/gladiator-ledger", "https://schema.org")
    for address in re.findall(r'"(https://[^"]+)"', data[0]):
        assert address.startswith(own), address


def test_robots_txt_lets_crawlers_in_and_names_the_sitemap():
    rules = [
        line.strip()
        for line in (SITE / "robots.txt").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.startswith("#")
    ]
    assert "User-agent: *" in rules and "Disallow: /" not in rules
    assert f"Sitemap: {HOME}sitemap.xml" in rules


def test_the_sitemap_lists_the_page_by_its_canonical_address():
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    listed = [loc.text for loc in ET.parse(SITE / "sitemap.xml").getroot().findall("s:url/s:loc", ns)]
    assert listed == [head().canonical]


def test_the_wordmark_is_the_site_and_the_label_is_the_part():
    page = (SITE / "index.html").read_text(encoding="utf-8")
    assert re.findall(r'<a class="brand"[^>]*>.*?</svg>([^<]*)</a>', page, re.DOTALL) == ["Gladiator Bench"]
    assert '<p class="eyebrow">Ledger</p>' in page
    assert "Gladiator Ledger" not in page
