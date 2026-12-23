"""What search engines and link previews read about the hosted page (site/, at https://ledger.gladiatorbench.com/):
the head's tags, the structured data, robots.txt and sitemap.xml. And what the browser is told the page may load
and contact (its content policy). The page's answers, and that the policy is enforced, are checked by
site/check.cjs."""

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
        self.equiv, self.inline = {}, []  # http-equiv tags; and anything a content policy refuses to run or apply

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and (attrs.get("name") or attrs.get("property")):
            self.meta[attrs.get("name") or attrs["property"]] = attrs.get("content") or ""
        if tag == "meta" and attrs.get("http-equiv"):
            self.equiv[attrs["http-equiv"].lower()] = attrs.get("content") or ""
        self.inline += [f"<{tag} {name}>" for name in attrs if name == "style" or name.startswith("on")]
        if tag == "script" and not attrs.get("src") and attrs.get("type") != "application/ld+json":
            self.inline.append("<script> with its code in the page")
        if tag == "style":
            self.inline.append("<style>")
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
    assert re.findall(r'<a class="brand"[^>]*>.*?</svg><span class="bn">([^<]*)</span></a>', page, re.DOTALL) == [
        "Gladiator Bench"
    ]
    assert '<p class="eyebrow">Ledger</p>' in page
    assert "Gladiator Ledger" not in page


def policy() -> dict[str, list[str]]:
    parts = (part.split() for part in head().equiv["content-security-policy"].split(";"))
    return {part[0]: part[1:] for part in parts if part}


def test_the_content_policy_starts_from_nothing_and_names_only_what_the_page_uses():
    named = policy()
    assert named["default-src"] == ["'none'"]
    assert named["script-src"] == ["'self'", "'wasm-unsafe-eval'"]  # its own scripts, and the database (WebAssembly)
    assert named["style-src"] == named["font-src"] == named["worker-src"] == ["'self'"]
    assert named["img-src"] == ["'self'", "data:"]  # the icon is written into the head
    assert named["base-uri"] == named["form-action"] == ["'none'"]
    for name, sources in named.items():
        assert not {"'unsafe-inline'", "'unsafe-eval'", "*", "https:", "http:", "blob:"} & set(sources), name


def test_the_content_policy_lets_the_page_reach_the_services_it_is_published_with_and_no_other_site():
    # A runner or live record named in data/live.json and missing here could not be reached from the page at
    # all, and the page would only say it does not answer. Beside them: a service on the visitor's own machine.
    live = json.loads((SITE / "data" / "live.json").read_text(encoding="utf-8"))
    published = {live[service].rstrip("/") for service in ("runner", "record") if live.get(service)}
    assert published, "data/live.json names no runner and no live record"
    assert all(re.fullmatch(r"https://[a-z0-9.-]+", address) for address in published), published
    assert set(policy()["connect-src"]) == {"'self'", *published, "http://localhost:*", "http://127.0.0.1:*"}


def test_the_page_itself_holds_nothing_its_content_policy_refuses():
    # an inline script, a style attribute, a <style> or an onclick= in index.html would simply not work
    assert head().inline == []
    text = (SITE / "index.html").read_text(encoding="utf-8")
    assert text.index("Content-Security-Policy") < min(text.index("<script"), text.index("<link"))


def test_the_top_bar_ends_with_sign_in_to_the_app():
    # Owner, 2026-12-19: Sign in on both top bars, gladiatorbench.com's and this one. It goes to the app's own
    # sign-in page, the address gladiatorbench.com uses, and stays on a phone where the other top-bar links hide.
    page = (SITE / "index.html").read_text(encoding="utf-8")
    nav = page.split('<nav class="site-nav"')[1].split("</nav>")[0]
    signin = re.findall(r'<a class="signin" href="([^"]+)">([^<]+)</a>', nav)
    assert signin == [("https://app.gladiatorbench.com/signin", "Sign in")]
    links_end = nav.index("</div>")
    assert links_end < nav.index('class="signin"') < nav.index('<details class="menu">'), (
        "after the links, outside them"
    )
    styles = (SITE / "styles.css").read_text(encoding="utf-8")
    phone = styles.split("@media (max-width: 820px) {")[1].split("\n}")[0]
    assert ".navlinks { display: none; }" in phone and ".site-nav .menu { display: block; }" in phone
    assert not re.search(r"\.signin[^{]*\{[^}]*display: none", styles)


def test_the_top_bar_is_the_shared_site_bar_with_a_phone_menu():
    # Owner, 2026-12-19 ("Do both"): the same site bar as gladiatorbench.com and the app's pages (gladiator-core PR
    # 67, gladiator-platform PR 366): the name goes home in the same tab; Results, Plans, Getting started and
    # Ledger, this page, marked as open (it read "Hackathon entry" until the owner changed it, 2026-12-22); in a
    # narrow window the same links in a Menu, a <details> with no script.
    page = (SITE / "index.html").read_text(encoding="utf-8")
    nav = page.split('<nav class="site-nav"')[1].split("</nav>")[0]
    brand = re.search(r'<a class="brand" href="([^"]+)"([^>]*)>', nav)
    assert brand.group(1) == "https://gladiatorbench.com/" and "target" not in brand.group(2)
    want = [
        ("https://results.gladiatorbench.com/", "", "Results"),
        ("https://app.gladiatorbench.com/plans", "", "Plans"),
        ("https://app.gladiatorbench.com/start", "", "Getting started"),
        ("https://ledger.gladiatorbench.com/", ' aria-current="page"', "Ledger"),
    ]
    row = nav.split('<div class="navlinks">')[1].split("</div>")[0]
    menu = nav.split('<details class="menu">')[1].split("</details>")[0]
    assert "<summary>Menu</summary>" in menu
    for links in (row, menu):
        assert re.findall(r'<a href="([^"]+)"([^>]*)>([^<]+)</a>', links) == want
    assert "target=" not in nav and "<script" not in nav


def test_the_top_bar_stays_in_view_and_nothing_lands_or_sticks_under_it():
    # Owner, 2026-12-16 ("Sticky header", first on the app's signed-in pages, gladiator-platform PR 329) and again on
    # 2026-12-22: a slim bar fixed at the top. site/check.cjs scrolls the page in a browser; this holds the parts.
    page = (SITE / "index.html").read_text(encoding="utf-8")
    # sticky holds only inside its parent, so the bar stands before the page's header, not in it
    assert page.index("<body>") < page.index('<nav class="site-nav"') < page.index('<header class="top">')
    styles = (SITE / "styles.css").read_text(encoding="utf-8")
    bar = re.search(r"^\.site-nav \{([^}]*)\}", styles, re.MULTILINE).group(1)
    assert "position: sticky; top: 0;" in bar and "min-height: var(--bar);" in bar
    assert "scroll-padding-top: var(--bar);" in re.search(r"^html \{([^}]*)\}", styles, re.MULTILINE).group(1)
    # the strip with what is chosen, and step 3's graph pane, stop below the bar
    assert "position: sticky; top: var(--bar);" in re.search(r"^\.trail \{([^}]*)\}", styles, re.MULTILINE).group(1)
    assert "position: sticky; top: calc(var(--bar) + 62px);" in styles
    # the open Menu scrolls by itself in a short window, since the bar it hangs from does not move
    menu = re.search(r"^\.site-nav \.menu \.list \{([^}]*)\}", styles, re.MULTILINE).group(1)
    assert "max-height: calc(100vh - var(--bar));" in menu and "overflow-y: auto;" in menu


def test_no_words_around_a_closed_race_say_one_can_start_here():
    # Owner, 2026-12-22 ("Yes, all seven"): own-key races are off on the public page, so the foot, the cards and
    # step 3 say where a race runs, and nothing says it can start here. site/check.cjs reads the drawn page.
    foot = " ".join((SITE / "index.html").read_text(encoding="utf-8").split('<footer class="foot">')[1].split())
    assert "A live race runs on your own machine with your own API key: two commands, in this project’s README." in foot
    assert "Read the note on provider rules there first." in foot and "separate race runner" not in foot
    app = (SITE / "app.js").read_text(encoding="utf-8")
    for gone in ["You can still race them below", "A race adds to the record", "the first race you run"]:
        assert gone not in app, gone
    assert "New in the library: no match on file yet" in app


def test_the_foot_of_the_page_leads_to_the_plans_sign_up_the_terms_and_where_it_is_going():
    page = (SITE / "index.html").read_text(encoding="utf-8")
    nav = page.split('<nav class="foot-nav"')[1].split("</nav>")[0]
    links = {text: href for href, text in re.findall(r'<a href="([^"]+)"[^>]*>([^<]+)</a>', nav)}
    assert links["Plans"] == "https://app.gladiatorbench.com/plans"
    # Sign-ups are open (Dec 17), so the foot leads to the app's own sign-up page, as its link reads there.
    assert links["Sign up"] == "https://app.gladiatorbench.com/signup"
    assert "Join the waitlist" not in links
    # A payment provider looks for these on the main sites before paid plans go live.
    assert links["Terms"] == "https://app.gladiatorbench.com/terms"
    assert links["Privacy"] == "https://app.gladiatorbench.com/privacy"
    assert links["Where it's going"] == "https://github.com/Loothore907/gladiator-core/blob/main/docs/PRODUCT.md"
    assert links["Built for the Relate by Neo4j hackathon"] == "https://devpost.com/software/gladiator-ledger"


def test_both_navs_lead_to_the_public_results_page():
    page = (SITE / "index.html").read_text(encoding="utf-8")
    for start in ('<nav class="site-nav"', '<nav class="foot-nav"'):
        nav = page.split(start)[1].split("</nav>")[0]
        links = {text: href for href, text in re.findall(r'<a href="([^"]+)"[^>]*>([^<]+)</a>', nav)}
        assert links["Results"] == "https://results.gladiatorbench.com/", start


def test_the_small_print_is_short_and_keeps_the_credits():
    # Owner, 2026-12-11: the footer was "huge and the small print isn't so small". It stays a few short sentences,
    # and keeps the Epoch credit its licence asks for and the hackathon line with the Relate link.
    page = (SITE / "index.html").read_text(encoding="utf-8")
    foot = page.split('<footer class="foot">')[1].split('<nav class="foot-nav"')[0]
    text = " ".join(re.sub(r"<[^>]+>", " ", foot).split())
    # The first paragraph is pinned word for word: the owner okayed these exact words for the page as it loads on
    # 2026-12-22 (the loaded page already said them), 14 more than before. What stands beside it stays as short as it was.
    first = (
        "Verdicts come from recorded matches you can replay here, and this page sends nothing you type anywhere. This "
        "view cannot start a match. A live race runs on your own machine with your own API key: two commands, in this "
        "project’s README. Read the note on provider rules there first."
    )
    assert text.startswith(first)
    rest = text.removeprefix(first).split()
    assert len(rest) <= 22, len(rest)
    for kept in ["Epoch AI", "epoch.ai/benchmarks", "CC BY 4.0", "Built for the Relate by Neo4j Hackathon, 2026"]:
        assert kept in text, kept
    assert '<a href="https://relatedb.ai" rel="noopener">Relate</a>' in foot
    styles = (SITE / "styles.css").read_text(encoding="utf-8")
    assert re.search(r"\.foot \.small-print \{[^}]*font-size: 12px", styles)
