"""Public-paper import security and API tests. Network access is mocked."""
import asyncio
import socket

import fitz
import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.main as main
import app.public_papers as papers


AUTH = {"Authorization": "Bearer verified_mock_token"}


def make_pdf():
    doc = fitz.open()
    doc.new_page().insert_text((50, 80), "Financial research paper")
    data = doc.tobytes()
    doc.close()
    return data


@pytest.mark.parametrize("url", [
    "http://example.org/p.pdf",
    "file:///etc/passwd",
    "https://localhost/p.pdf",
    "https://127.0.0.1/p.pdf",
    "https://[::1]/p.pdf",
    "https://admin:password@example.org/p.pdf",
    "https://example.org:8080/p.pdf",
    "https://metadata.google.internal/latest",
    "https://example.org/p.pdf\r\nHost:localhost",
])
def test_unsafe_urls_rejected(url):
    with pytest.raises(HTTPException) as exc:
        papers._validate_public_https_url(url)
    assert exc.value.status_code == 422


def test_safe_url_normalized():
    assert papers._validate_public_https_url("https://Example.Org/p.pdf#page=2") == (
        "https://example.org/p.pdf", "example.org"
    )


@pytest.mark.parametrize("address", [
    "127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1", "fc00::1",
])
def test_ssrf_private_dns_rejected(monkeypatch, address):
    monkeypatch.setattr(papers.socket, "getaddrinfo", lambda *args, **kwargs: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443))
    ])
    with pytest.raises(HTTPException):
        asyncio.run(papers._resolve_public_target("https://publisher.org/a.pdf"))


def test_ssrf_rejects_mixed_public_private_dns(monkeypatch):
    monkeypatch.setattr(papers.socket, "getaddrinfo", lambda *args, **kwargs: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", 443)),
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.1", 443)),
    ])
    with pytest.raises(HTTPException):
        asyncio.run(papers._resolve_public_target("https://publisher.org/a.pdf"))


def test_public_dns_pins_actual_destination(monkeypatch):
    monkeypatch.setattr(papers.socket, "getaddrinfo", lambda *args, **kwargs: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", 443))
    ])
    assert asyncio.run(papers._resolve_public_target("https://publisher.org/a.pdf")) == (
        "https://1.1.1.1/a.pdf", "publisher.org"
    )


def test_pdf_validation_and_limits():
    papers._validate_pdf(make_pdf())
    for data in [b"<html>bad</html>", b"%PDF-" + b"x" * papers.MAX_PDF_BYTES]:
        with pytest.raises(HTTPException):
            papers._validate_pdf(data)
    doc = fitz.open()
    doc.new_page()
    encrypted = doc.tobytes(
        encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="user"
    )
    doc.close()
    with pytest.raises(HTTPException):
        papers._validate_pdf(encrypted)


def test_both_routes_require_auth():
    api = TestClient(main.app)
    assert api.get("/api/public-papers/search?query=ETF").status_code == 401
    assert api.post("/api/public-papers/download", json={"url": "https://publisher.org/a.pdf"}).status_code == 401
    assert api.get("/api/public-papers/search?query=x", headers=AUTH).status_code == 422


def test_openalex_normalizes_oa_pdf_and_unknown_license():
    item = papers._paper_search_item({
        "id": "https://openalex.org/W1",
        "title": "ETF arbitrage",
        "publication_year": 2026,
        "authorships": [{"author": {"display_name": "Researcher"}}],
        "cited_by_count": 1234,
        "open_access": {"is_oa": True},
        "best_oa_location": {"is_oa": True, "pdf_url": "https://publisher.org/etf.pdf"},
    })
    assert item["pdf_url"] == "https://publisher.org/etf.pdf"
    assert item["authors"] == ["Researcher"]
    assert item["cited_by_count"] == 1234
    assert item["license"] == "미확인"
    assert papers._paper_search_item({"title": "No PDF", "open_access": {"is_oa": True}})["pdf_url"] is None


def test_search_uses_server_optional_key_and_pagination(monkeypatch):
    async def authenticate(token):
        assert token == "verified_mock_token"
        return "verified-user"
    monkeypatch.setattr(papers, "_authenticated_user", authenticate)
    monkeypatch.setenv("OPENALEX_API_KEY", "qa_key")
    requests = []
    class Client:
        def __init__(self, *args, **kwargs): assert kwargs["trust_env"] is False
        async def __aenter__(self): return self
        async def __aexit__(self, *args): return None
        async def get(self, url, *, params, headers):
            requests.append((url, params, headers))
            return httpx.Response(200, json={"meta": {"count": 250}, "results": [{
                "id": "https://openalex.org/W1", "title": "Portfolio",
                "cited_by_count": 456,
                "best_oa_location": {"is_oa": True, "pdf_url": "https://publisher.org/a.pdf"},
                "open_access": {"is_oa": True},
            }]})
    monkeypatch.setattr(papers.httpx, "AsyncClient", Client)
    res = TestClient(main.app).get(
        "/api/public-papers/search?query=ETF&page=2&sort=citations_desc", headers=AUTH
    )
    assert res.status_code == 200
    assert res.json()["has_more"] is True
    assert res.json()["per_page"] == 100
    assert res.json()["results"][0]["title"] == "Portfolio"
    assert res.json()["results"][0]["cited_by_count"] == 456
    assert requests[0][1]["page"] == 2
    assert requests[0][1]["per_page"] == 100
    assert requests[0][1]["sort"] == "cited_by_count:desc"
    assert requests[0][2]["Authorization"] == "Bearer qa_key"


def test_download_endpoint_returns_pdf_without_privileged_write(monkeypatch):
    data = make_pdf()
    async def authenticate(token): return "verified-user"
    async def download(url):
        assert url == "https://publisher.org/p.pdf"
        return data
    monkeypatch.setattr(papers, "_authenticated_user", authenticate)
    monkeypatch.setattr(papers, "_download_external_pdf", download)
    res = TestClient(main.app).post(
        "/api/public-papers/download", json={"url": "https://publisher.org/p.pdf"}, headers=AUTH
    )
    assert res.status_code == 200 and res.content == data
    assert res.headers["cache-control"] == "no-store"
    assert res.headers["content-type"] == "application/pdf"


def test_external_download_uses_pinned_host_and_tls_sni(monkeypatch):
    data = make_pdf()
    async def resolve(url): return "https://1.1.1.1/p.pdf", "publisher.org"
    monkeypatch.setattr(papers, "_resolve_public_target", resolve)
    cls = httpx.AsyncClient
    seen = []
    def respond(request):
        seen.append(request)
        return httpx.Response(200, content=data)
    monkeypatch.setattr(papers.httpx, "AsyncClient", lambda **kwargs: cls(transport=httpx.MockTransport(respond)))
    assert asyncio.run(papers._download_external_pdf("https://publisher.org/p.pdf")) == data
    assert str(seen[0].url) == "https://1.1.1.1/p.pdf"
    assert seen[0].headers["Host"] == "publisher.org"
    assert seen[0].extensions["sni_hostname"] == "publisher.org"


def test_redirect_to_private_url_is_rejected(monkeypatch):
    async def resolve(url): return "https://1.1.1.1/p.pdf", "publisher.org"
    monkeypatch.setattr(papers, "_resolve_public_target", resolve)
    cls = httpx.AsyncClient
    seen = []
    def respond(request):
        seen.append(request)
        return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})
    monkeypatch.setattr(papers.httpx, "AsyncClient", lambda **kwargs: cls(transport=httpx.MockTransport(respond)))
    with pytest.raises(HTTPException) as exc:
        asyncio.run(papers._download_external_pdf("https://publisher.org/p.pdf"))
    assert exc.value.status_code == 422 and len(seen) == 1


def test_streaming_content_size_limit_without_length_header(monkeypatch):
    async def resolve(url): return "https://1.1.1.1/p.pdf", "publisher.org"
    monkeypatch.setattr(papers, "_resolve_public_target", resolve)
    cls = httpx.AsyncClient
    def respond(request):
        return httpx.Response(200, content=b"%PDF-" + b"x" * papers.MAX_PDF_BYTES)
    monkeypatch.setattr(papers.httpx, "AsyncClient", lambda **kwargs: cls(transport=httpx.MockTransport(respond)))
    with pytest.raises(HTTPException) as exc:
        asyncio.run(papers._download_external_pdf("https://publisher.org/p.pdf"))
    assert exc.value.status_code == 413


def test_recommendations_return_citation_counts_and_cache_by_topic(monkeypatch):
    async def authenticate(token):
        assert token == "verified_mock_token"
        return "verified-user"
    monkeypatch.setattr(papers, "_authenticated_user", authenticate)
    papers._RECOMMENDATION_CACHE.update({"expires_at": 0.0, "results": []})
    calls = []
    class Client:
        def __init__(self, *args, **kwargs):
            assert kwargs["trust_env"] is False
        async def __aenter__(self): return self
        async def __aexit__(self, *args): return None
        async def get(self, url, *, params, headers):
            calls.append(params)
            term = params["search"]
            slug = str(len(calls))
            return httpx.Response(200, json={
                "meta": {"count": 25},
                "results": [{
                    "id": "https://openalex.org/W" + slug,
                    "title": "Recommended " + term,
                    "publication_year": 2024,
                    "cited_by_count": 1000 - len(calls),
                    "authorships": [{"author": {"display_name": "Research Author"}}],
                    "best_oa_location": {
                        "is_oa": True, "pdf_url": "https://publisher.org/" + slug + ".pdf",
                        "landing_page_url": "https://publisher.org/" + slug,
                        "license": "cc-by",
                    },
                    "open_access": {"is_oa": True},
                }],
            })
    monkeypatch.setattr(papers.httpx, "AsyncClient", Client)
    client = TestClient(main.app)
    response = client.get("/api/public-papers/recommendations", headers=AUTH)
    assert response.status_code == 200
    body = response.json()
    assert len(body["results"]) == 4
    assert len(calls) == 4
    assert all(call["sort"] == "cited_by_count:desc" for call in calls)
    assert all(call["per_page"] == 25 for call in calls)
    assert all(item["cited_by_count"] > 0 for item in body["results"])
    assert len({item["category"] for item in body["results"]}) == 4
    cached = client.get("/api/public-papers/recommendations", headers=AUTH)
    assert cached.status_code == 200
    assert cached.json()["cached"] is True
    assert len(calls) == 4


def test_author_sort_is_supported_for_client_side_sorting(monkeypatch):
    async def authenticate(token): return "verified-user"
    monkeypatch.setattr(papers, "_authenticated_user", authenticate)
    requests = []
    class Client:
        def __init__(self, *args, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): return None
        async def get(self, url, *, params, headers):
            requests.append(params)
            return httpx.Response(200, json={"meta": {"count": 1}, "results": []})
    monkeypatch.setattr(papers.httpx, "AsyncClient", Client)
    response = TestClient(main.app).get(
        "/api/public-papers/search?query=ETF&sort=author_asc", headers=AUTH
    )
    assert response.status_code == 200
    assert response.json()["sort"] == "author_asc"
    assert "sort" not in requests[0]


def test_recommendations_require_authentication():
    response = TestClient(main.app).get("/api/public-papers/recommendations")
    assert response.status_code == 401


def oa_work(number, **overrides):
    return {
        "id": f"https://openalex.org/W{number}",
        "title": f"Portfolio {number}",
        "open_access": {"is_oa": True},
        "best_oa_location": {"is_oa": True, "pdf_url": f"https://publisher.org/{number}.pdf"},
        **overrides,
    }


@pytest.fixture
def public_api(monkeypatch):
    async def authenticate(token):
        assert token == "verified_mock_token"
        return "verified-user"

    monkeypatch.setattr(papers, "_authenticated_user", authenticate)
    monkeypatch.setattr(papers, "_RECOMMENDATION_CACHE", {"expires_at": 0.0, "results": [], "partial": False})
    client = httpx.AsyncClient

    def make_api(handler):
        monkeypatch.setattr(
            papers.httpx, "AsyncClient",
            lambda **kwargs: client(transport=httpx.MockTransport(handler), **kwargs),
        )
        return TestClient(main.app, headers=AUTH)

    return make_api


def test_openalex_falls_back_to_primary_pdf_with_its_own_license():
    item = papers._paper_search_item(oa_work(
        1, best_oa_location={"is_oa": True, "license": "cc-by"},
        primary_location={"is_oa": True, "pdf_url": "https://publisher.org/copy.pdf",
                          "license": "cc-by-nc", "landing_page_url": "https://publisher.org/copy"},
    ))
    assert item["pdf_url"] == "https://publisher.org/copy.pdf"
    assert item["landing_url"] == "https://publisher.org/copy"
    assert item["license"] == "cc-by-nc"


@pytest.mark.parametrize("invalid", [None, -1, True, "123"])
def test_openalex_missing_or_invalid_citation_is_distinct_from_zero(invalid):
    item = papers._paper_search_item(oa_work(1, cited_by_count=invalid))
    assert item["cited_by_count"] == 0
    assert item["citation_count_known"] is False
    assert papers._paper_search_item(oa_work(1, cited_by_count=0))["citation_count_known"] is True


def test_listing_preserves_distinct_missing_ids_and_handles_irregular_metadata(public_api):
    rows = [
        oa_work(1, id=None, doi="https://doi.org/10.1234/A", authorships=42, publication_year=True),
        oa_work(2, id="", open_access=[], authorships=[None, {"author": {"display_name": "  Kim  "}}]),
        {"id": None}, None, oa_work(3, open_access={"is_oa": False}),
    ]
    api = public_api(lambda request: httpx.Response(200, json={"results": rows, "meta": "unknown"}))
    response = api.get("/api/public-papers/search?query=ETF")
    assert response.status_code == 200
    first, second = response.json()["results"]
    assert first["id"] and second["id"] and first["id"] != second["id"]
    assert first["landing_url"] == "https://doi.org/10.1234/A"
    assert first["authors"] == [] and first["year"] is None
    assert second["authors"] == ["Kim"]
    assert response.json()["total"] == len(rows)


def test_listing_suppresses_closed_or_unsupported_links():
    item = papers._paper_search_item(oa_work(
        1, best_oa_location={"is_oa": True, "pdf_url": "https://127.0.0.1/abc.pdf",
                             "landing_page_url": "https://private.internal/abc"},
        primary_location={"is_oa": False, "pdf_url": "https://publisher.org/paid.pdf"},
    ))
    assert item["pdf_url"] is None
    assert item["landing_url"] == "https://openalex.org/W1"
    closed = papers._paper_search_item(oa_work(1, open_access={"is_oa": False}))
    assert not closed["is_open_access"] and closed["pdf_url"] is None


def test_search_deduplicates_and_ranks_unknown_citations_after_verified_zero(public_api):
    rows = [
        oa_work(1, doi="https://doi.org/10.1234/abc", best_oa_location=None),
        oa_work(2, doi="10.1234/ABC", cited_by_count=1),
        oa_work(3), oa_work(4, cited_by_count=0),
        oa_work(5, cited_by_count=4),
    ]
    api = public_api(lambda request: httpx.Response(200, json={"results": rows, "meta": {"count": 180}}))
    body = api.get("/api/public-papers/search?query=ETF&sort=citations_desc").json()
    assert [i["title"] for i in body["results"]] == ["Portfolio 5", "Portfolio 2", "Portfolio 4", "Portfolio 3"]
    assert body["results"][1]["pdf_url"] == "https://publisher.org/2.pdf"
    assert body["total"] == 180 and body["has_more"] is True


def test_missing_total_keeps_pagination_available_up_to_page_limit(public_api):
    rows = [oa_work(i) for i in range(100)]
    api = public_api(lambda request: httpx.Response(200, json={"results": rows}))
    body = api.get("/api/public-papers/search?query=ETF&page=2").json()
    assert body["total"] == 200 and body["has_more"] is True
    assert api.get("/api/public-papers/search?query=ETF&page=100").json()["has_more"] is False


def test_partial_recommendations_refill_topics_and_preserve_status_on_cache_hit(public_api, monkeypatch):
    calls = []
    topics = [term for _, term in papers.RECOMMENDATION_TOPICS]

    def reply(request):
        topic = topics.index(request.url.params["search"])
        calls.append(topic)
        if topic == 0:
            return httpx.Response(200, json={"results": [oa_work(1, doi="10.1234/alpha")]})
        if topic == 1:
            rows = [oa_work(2, doi="https://doi.org/10.1234/ALPHA"), oa_work(3), oa_work(4), oa_work(5)]
            return httpx.Response(200, json={"results": rows})
        return httpx.Response(429)

    api = public_api(reply)
    first = api.get("/api/public-papers/recommendations").json()
    assert first["partial"] and not first["cached"]
    assert [item["title"] for item in first["results"]] == ["Portfolio 1", "Portfolio 3", "Portfolio 4", "Portfolio 5"]
    cached = api.get("/api/public-papers/recommendations").json()
    assert cached["cached"] and cached["partial"] and len(calls) == 4
    remaining = papers._RECOMMENDATION_CACHE["expires_at"] - papers.time.monotonic()
    assert 0 < remaining <= papers.PARTIAL_RECOMMENDATION_TTL_SECONDS < papers.RECOMMENDATION_CACHE_TTL_SECONDS
    monkeypatch.setitem(papers._RECOMMENDATION_CACHE, "expires_at", 0.0)
    assert not api.get("/api/public-papers/recommendations").json()["cached"]
    assert len(calls) == 8


@pytest.mark.parametrize(("status", "expected", "advice"), [
    (403, 502, "직접 추가"), (404, 502, "최신 주소"), (429, 503, "잠시 후"), (200, 422, "PDF 링크"),
])
def test_download_errors_offer_recovery(public_api, monkeypatch, status, expected, advice):
    async def resolve(url):
        return "https://1.1.1.1/p.pdf", "publisher.org"

    monkeypatch.setattr(papers, "_resolve_public_target", resolve)
    api = public_api(lambda request: httpx.Response(status, content=b"<html>Login required</html>"))
    response = api.post("/api/public-papers/download", json={"url": "https://publisher.org/p.pdf"})
    assert response.status_code == expected
    assert advice in response.json()["detail"]


def test_import_with_slow_source_has_total_deadline_and_cancels_download(public_api, monkeypatch):
    cancelled = []

    async def delayed_download(url):
        try:
            await asyncio.sleep(0.1)
            return make_pdf()
        except asyncio.CancelledError:
            cancelled.append(url)
            raise

    monkeypatch.setattr(papers, "_download_external_pdf", delayed_download)
    monkeypatch.setattr(papers, "DOWNLOAD_DEADLINE_SECONDS", 0.02, raising=False)
    api = public_api(lambda request: pytest.fail("No real network requests"))
    url = "https://publisher.org/slow.pdf"
    response = api.post("/api/public-papers/download", json={"url": url})
    assert response.status_code == 504 and "직접 추가" in response.json()["detail"]
    assert cancelled == [url]
