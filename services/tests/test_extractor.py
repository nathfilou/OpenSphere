from opensphere_services.extraction.extractor import extract

SAMPLE = """<!doctype html>
<html><head>
<title>OpenSphere — example</title>
<meta name="description" content="A test page">
</head><body>
<nav><a href="/about">About</a></nav>
<main>
<h1>Welcome</h1>
<p>This is the main content. It is long enough to be extracted.</p>
<a href="https://external.example/x" rel="nofollow">External</a>
<a href="/relative/path?b=2&a=1">Relative</a>
<a href="javascript:void(0)">skip me</a>
</main>
</body></html>"""


def test_title_and_description():
    p = extract(SAMPLE, "https://example.com/page")
    assert p.title == "OpenSphere — example"
    assert p.description == "A test page"


def test_canonical_domain():
    p = extract(SAMPLE, "https://www.Example.com/Page#frag")
    assert p.canonical_url == "https://example.com/Page"
    assert p.domain == "example.com"


def test_links_internal_external():
    p = extract(SAMPLE, "https://example.com/page")
    hrefs = {l.href for l in p.links}
    assert "https://example.com/about" in hrefs
    assert "https://example.com/relative/path?a=1&b=2" in hrefs
    assert "https://external.example/x" in hrefs
    assert all(not h.startswith("javascript:") for h in hrefs)


def test_nofollow_flag():
    p = extract(SAMPLE, "https://example.com/page")
    ext = next(l for l in p.links if l.href == "https://external.example/x")
    assert ext.nofollow is True
    assert ext.internal is False


def test_content_hash_stable():
    a = extract(SAMPLE, "https://example.com/page")
    b = extract(SAMPLE, "https://example.com/page")
    assert a.content_hash == b.content_hash