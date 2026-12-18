"""Authenticated public academic-paper discovery and PDF import proxy.

Security: public HTTPS only, DNS/IP pinning (SSRF and rebinding defense),
manual redirect validation, size/page limits and no privileged Storage writes.
The browser receives validated PDF bytes and reuses its existing owner-scoped
upload flow; server credentials are never used for user paper creation.
"""
from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import socket
import time
from urllib.parse import urljoin, urlsplit, urlunsplit

import fitz
import httpx
from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import Response

router = APIRouter(prefix="/api/public-papers", tags=["public-papers"])
MAX_PDF_BYTES = 30 * 1024 * 1024
MAX_PDF_PAGES = 300
MAX_REDIRECTS = 3
DOWNLOAD_DEADLINE_SECONDS = 45
OPENALEX_URL = "https://api.openalex.org/works"
USER_AGENT = "PaperSignal-PublicResearch/1.0"
OPENALEX_PAGE_SIZE = 100
RECOMMENDATION_CACHE_TTL_SECONDS = 15 * 60
PARTIAL_RECOMMENDATION_TTL_SECONDS = 60
RECOMMENDATION_TOPICS = (
    ("자산가격·금융시장", "asset pricing financial markets"),
    ("포트폴리오·위험관리", "portfolio optimization investment risk"),
    ("ETF·시장 미시구조", "exchange traded funds market microstructure"),
    ("거시경제·금리·환율", "interest rates exchange rates monetary policy"),
)
_RECOMMENDATION_CACHE: dict = {"expires_at": 0.0, "results": [], "partial": False}
OPENALEX_SELECT = (
    "id,title,publication_year,publication_date,doi,authorships,"
    "best_oa_location,primary_location,open_access,cited_by_count"
)
_HOST_PART = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def _bearer_token(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    token = authorization.partition(" ")[2].strip()
    if not token:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    return token


async def _authenticated_user(token: str) -> str:
    # Lazy import avoids a cycle when main includes this router.
    from app import main
    if not main.SUPABASE_URL or not main.SUPABASE_KEY:
        raise HTTPException(status_code=503, detail="인증 서비스가 설정되지 않았습니다.")
    async with httpx.AsyncClient(timeout=15) as client:
        return await main._verify_user(client, token)


def _validate_public_https_url(url: str) -> tuple[str, str]:
    """Reject private destinations before any DNS lookup or network request."""
    if not isinstance(url, str) or not url or len(url) > 2048 or any(
        ord(char) < 33 or ord(char) == 127 for char in url
    ):
        raise HTTPException(status_code=422, detail="유효한 공개 HTTPS PDF 주소를 입력해 주세요.")
    try:
        parsed = urlsplit(url)
        port = parsed.port
        raw_host = parsed.hostname or ""
        host = raw_host.encode("idna").decode("ascii").lower().rstrip(".")
    except (ValueError, UnicodeError):
        raise HTTPException(status_code=422, detail="PDF 주소 형식이 올바르지 않습니다.")
    if (
        parsed.scheme.lower() != "https"
        or not host
        or parsed.username is not None
        or parsed.password is not None
        or port not in (None, 443)
        or len(host) > 253
        or "." not in host
        or host.endswith((".local", ".internal", ".localhost", ".test", ".invalid"))
        or not all(_HOST_PART.fullmatch(part) for part in host.split("."))
    ):
        raise HTTPException(status_code=422, detail="공개 HTTPS 주소(443 포트)만 가져올 수 있습니다.")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise HTTPException(status_code=422, detail="IP 주소로 직접 연결할 수 없습니다.")
    # Keep the original URL for redirect resolution; never forward fragments.
    normalized = urlunsplit(("https", host, parsed.path or "/", parsed.query, ""))
    return normalized, host


async def _resolve_public_target(url: str) -> tuple[str, str]:
    """Pin the actual connection to validated public DNS addresses.

    Merely checking DNS then resolving it again in an HTTP client is unsafe:
    an attacker can return a public address first and an internal one later.
    We connect to the vetted IP and set SNI/Host to the original hostname.
    """
    normalized, host = _validate_public_https_url(url)
    try:
        records = await asyncio.wait_for(
            asyncio.to_thread(socket.getaddrinfo, host, 443, type=socket.SOCK_STREAM),
            timeout=5.0,
        )
    except (OSError, TimeoutError):
        raise HTTPException(status_code=422, detail="공개 PDF 서버의 주소를 확인할 수 없습니다.")
    addresses = sorted({record[4][0] for record in records})
    if not addresses:
        raise HTTPException(status_code=422, detail="공개 PDF 서버의 주소를 확인할 수 없습니다.")
    for address in addresses:
        candidate = ipaddress.ip_address(address)
        if (
            not candidate.is_global
            or candidate.is_multicast
            or candidate.is_reserved
            or candidate.is_unspecified
        ):
            raise HTTPException(status_code=422, detail="내부망·사설망 주소는 가져올 수 없습니다.")
    address = ipaddress.ip_address(addresses[0])
    ip_host = f"[{address}]" if address.version == 6 else str(address)
    parsed = urlsplit(normalized)
    return urlunsplit(("https", ip_host, parsed.path, parsed.query, "")), host


def _validate_pdf(data: bytes) -> None:
    if len(data) < 5 or not data.startswith(b"%PDF-") or len(data) > MAX_PDF_BYTES:
        raise HTTPException(status_code=422, detail="30MB 이하의 PDF 원본 파일만 가져올 수 있습니다.")
    try:
        with fitz.open(stream=data, filetype="pdf") as document:
            if document.needs_pass or not 1 <= len(document) <= MAX_PDF_PAGES:
                raise HTTPException(status_code=422, detail="암호화된 PDF 또는 300페이지 초과 문서는 지원하지 않습니다.")
    except HTTPException:
        raise
    except (fitz.FileDataError, ValueError, RuntimeError):
        raise HTTPException(status_code=422, detail="PDF 파일을 열 수 없습니다.")


async def _download_external_pdf(url: str) -> bytes:
    current, _ = _validate_public_https_url(url)
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(20.0, connect=8.0),
        follow_redirects=False,
        trust_env=False,
    ) as client:
        for hop in range(MAX_REDIRECTS + 1):
            pinned_url, hostname = await _resolve_public_target(current)
            request = client.build_request(
                "GET",
                pinned_url,
                headers={"Host": hostname, "Accept": "application/pdf", "User-Agent": USER_AGENT},
                extensions={"sni_hostname": hostname},
            )
            try:
                response = await client.send(request, stream=True)
            except (httpx.RequestError, OSError, TimeoutError):
                raise HTTPException(status_code=502, detail="외부 PDF 서버에 연결하지 못했습니다.")
            try:
                if response.status_code in (301, 302, 303, 307, 308):
                    location = response.headers.get("location", "")
                    if not location or hop == MAX_REDIRECTS:
                        raise HTTPException(status_code=422, detail="PDF 주소의 리디렉션이 너무 많습니다.")
                    try:
                        current, _ = _validate_public_https_url(urljoin(current, location))
                    except ValueError:
                        raise HTTPException(status_code=422, detail="PDF 제공처의 이동 주소가 올바르지 않습니다.")
                    continue
                if response.status_code in (401, 403):
                    raise HTTPException(status_code=502, detail="제공처에서 자동 다운로드를 허용하지 않습니다. 원문 페이지에서 PDF를 받아 직접 추가해 주세요.")
                if response.status_code in (404, 410):
                    raise HTTPException(status_code=502, detail="이 주소에서 PDF를 찾을 수 없습니다. 원문 페이지에서 최신 주소를 확인해 주세요.")
                if response.status_code in (429, 503):
                    raise HTTPException(status_code=503, detail="PDF 제공처의 요청이 많습니다. 잠시 후 다시 시도해 주세요.")
                if response.status_code != 200:
                    raise HTTPException(status_code=502, detail="공개 PDF 원문을 다운로드하지 못했습니다.")
                size = response.headers.get("content-length", "")
                if size.isdigit() and int(size) > MAX_PDF_BYTES:
                    raise HTTPException(status_code=413, detail="30MB를 초과하는 PDF는 가져올 수 없습니다.")
                content = bytearray()
                try:
                    async for chunk in response.aiter_bytes():
                        if len(content) + len(chunk) > MAX_PDF_BYTES:
                            raise HTTPException(status_code=413, detail="30MB를 초과하는 PDF는 가져올 수 없습니다.")
                        content.extend(chunk)
                        if len(content) >= 5 and not content.startswith(b"%PDF-"):
                            raise HTTPException(status_code=422, detail="PDF 파일로 바로 연결되는 주소가 필요합니다. 원문 페이지에서 PDF 링크를 복사해 주세요.")
                except httpx.RequestError:
                    raise HTTPException(status_code=502, detail="PDF 다운로드 중 연결이 끊어졌습니다.")
                result = bytes(content)
                _validate_pdf(result)
                return result
            finally:
                await response.aclose()
    raise HTTPException(status_code=502, detail="PDF 다운로드에 실패했습니다.")


def _text(value: object, limit: int) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _metadata_url(value: object) -> str | None:
    # Filter unusable links before offering them to the browser. The download
    # endpoint independently resolves and pins each destination, including redirects.
    if isinstance(value, str) and value.strip():
        try:
            return _validate_public_https_url(value.strip())[0]
        except HTTPException:
            pass
    return None


def _doi_key(doi: str) -> str:
    suffix = re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", doi.casefold())
    return suffix if re.fullmatch(r"10\.\d+/\S+", suffix) else ""


def _paper_search_item(work: dict) -> dict:
    oa = work.get("open_access")
    oa_flag = oa.get("is_oa") if isinstance(oa, dict) else None
    locations = [
        source for source in (work.get("best_oa_location"), work.get("primary_location"))
        if isinstance(source, dict) and source.get("is_oa") is True and oa_flag is not False
    ]
    # Keep the licence and original page tied to the actual PDF source.
    location = locations[0] if locations else {}
    pdf_url = None
    for source in locations:
        pdf_url = _metadata_url(source.get("pdf_url"))
        if pdf_url:
            location = source
            break

    authors = []
    authorships = work.get("authorships")
    if isinstance(authorships, list):
        for authorship in authorships[:4]:
            author = authorship.get("author") if isinstance(authorship, dict) else None
            name = _text(author.get("display_name"), 100) if isinstance(author, dict) else ""
            if name:
                authors.append(name)

    work_id = _text(work.get("id"), 150)
    doi = _text(work.get("doi"), 250)
    doi_key = _doi_key(doi)
    doi_url = (_metadata_url(doi) or _metadata_url("https://doi.org/" + doi_key)) if doi_key else None
    landing_url = _metadata_url(location.get("landing_page_url")) or doi_url or _metadata_url(work_id)
    citations = work.get("cited_by_count")
    known = type(citations) is int and citations >= 0
    year = work.get("publication_year")
    return {
        "id": work_id or doi_url or pdf_url or landing_url or "",
        "title": _text(work.get("title"), 500) or _text(work.get("display_name"), 500) or "제목 없음",
        "year": year if type(year) is int and 1000 <= year <= 9999 else None,
        "doi": doi,
        "authors": authors,
        "cited_by_count": citations if known else 0,
        "citation_count_known": known,
        "pdf_url": pdf_url,
        "landing_url": landing_url or "",
        "license": _text(location.get("license"), 80) or "미확인",
        "is_open_access": oa_flag is True or bool(locations),
    }


def _unique_papers(items: list[dict], seen: set[str] | None = None, limit: int = OPENALEX_PAGE_SIZE) -> list[dict]:
    """Keep upstream rank and prefer a usable copy when the same work recurs."""
    seen = set() if seen is None else seen
    positions: dict[str, int] = {}
    results: list[dict] = []
    for item in items:
        if not item["id"]:
            continue
        keys = ["id:" + item["id"]]
        if doi := _doi_key(item["doi"]):
            keys.append("doi:" + doi)
        if item["pdf_url"]:
            keys.append("pdf:" + item["pdf_url"])
        if any(key in seen for key in keys):
            continue
        index = next((positions[key] for key in keys if key in positions), None)
        if index is None:
            if len(results) == limit:
                break
            index = len(results)
            results.append(item)
        elif item["pdf_url"] and not results[index]["pdf_url"]:
            results[index] = item
        for key in keys:
            positions[key] = index
    seen.update(positions)
    return results


@router.get("/search")
async def search_papers(
    query: str = Query(min_length=2, max_length=200),
    page: int = Query(default=1, ge=1, le=100),
    sort: str = Query(default="relevance"),
    authorization: str | None = Header(default=None),
) -> dict:
    token = _bearer_token(authorization)
    await _authenticated_user(token)
    term = query.strip()
    if len(term) < 2:
        raise HTTPException(status_code=422, detail="검색어를 두 글자 이상 입력해 주세요.")
    sort_options = {
        "relevance": None,
        "citations_desc": "cited_by_count:desc",
        "title_asc": "display_name:asc",
        "year_desc": "publication_date:desc",
        # OpenAlex does not provide a work-list sort by nested author name.
        # The frontend sorts all results already loaded in its current result set.
        "author_asc": None,
    }
    if sort not in sort_options:
        raise HTTPException(status_code=422, detail="지원하지 않는 논문 정렬 기준입니다.")
    params = {
        "search": term,
        "filter": "is_oa:true",
        "page": page,
        "per_page": OPENALEX_PAGE_SIZE,
        "select": OPENALEX_SELECT,
    }
    if sort_options[sort]:
        params["sort"] = sort_options[sort]
    key = os.getenv("OPENALEX_API_KEY", "").strip()
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    if key:
        headers["Authorization"] = "Bearer " + key
    try:
        async with httpx.AsyncClient(timeout=15, trust_env=False) as client:
            response = await client.get(OPENALEX_URL, params=params, headers=headers)
    except httpx.RequestError:
        raise HTTPException(status_code=502, detail="공개 논문 검색 서비스를 연결할 수 없습니다.")
    if response.status_code == 429:
        raise HTTPException(status_code=429, detail="공개 논문 검색 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.")
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail="공개 논문 검색 서비스 요청이 실패했습니다.")
    try:
        payload = response.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
            raise ValueError("invalid OpenAlex response")
        raw = payload["results"][:OPENALEX_PAGE_SIZE]
        normalized = (_paper_search_item(work) for work in raw if isinstance(work, dict))
        items = _unique_papers([item for item in normalized if item["is_open_access"]])
        if sort == "citations_desc":
            items.sort(key=lambda item: (not item["citation_count_known"], -item["cited_by_count"]))
        # Provider totals refer to the upstream page, before filtering duplicates.
        # If the count is absent, a full raw page can still lead to more results.
        meta = payload.get("meta")
        count = meta.get("count") if isinstance(meta, dict) else None
        known = type(count) is int and count >= 0
        offset = (page - 1) * OPENALEX_PAGE_SIZE
        total = max(count if known else 0, offset + len(raw) if raw else 0)
        has_more = page * OPENALEX_PAGE_SIZE < total if known else len(raw) == OPENALEX_PAGE_SIZE
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=502, detail="공개 논문 검색 결과를 해석할 수 없습니다.")
    return {
        "source": "OpenAlex",
        "query": term,
        "page": page,
        "per_page": OPENALEX_PAGE_SIZE,
        "sort": sort,
        "total": total,
        "has_more": bool(items) and page < 100 and has_more,
        "results": items,
    }


@router.get("/recommendations")
async def recommended_papers(
    authorization: str | None = Header(default=None),
) -> dict:
    token = _bearer_token(authorization)
    await _authenticated_user(token)
    now = time.monotonic()
    cached = _RECOMMENDATION_CACHE
    if cached["expires_at"] > now and cached["results"]:
        return {"source": "OpenAlex", "results": cached["results"], "cached": True, "partial": cached["partial"]}

    key = os.getenv("OPENALEX_API_KEY", "").strip()
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    if key:
        headers["Authorization"] = "Bearer " + key

    async def fetch_topic(client: httpx.AsyncClient, category: str, term: str) -> list[dict]:
        params = {
            "search": term,
            "filter": "is_oa:true",
            "sort": "cited_by_count:desc",
            "page": 1,
            "per_page": 25,
            "select": OPENALEX_SELECT,
        }
        try:
            response = await client.get(OPENALEX_URL, params=params, headers=headers)
        except httpx.RequestError:
            raise HTTPException(status_code=502, detail="공개 논문 추천 서비스를 연결할 수 없습니다.")
        if response.status_code == 429:
            raise HTTPException(status_code=429, detail="공개 논문 검색 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.")
        if response.status_code >= 400:
            raise HTTPException(status_code=502, detail="공개 논문 추천 서비스 요청이 실패했습니다.")
        try:
            payload = response.json()
            if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
                raise ValueError("invalid OpenAlex recommendation response")
        except (ValueError, TypeError):
            raise HTTPException(status_code=502, detail="공개 논문 추천 결과를 해석할 수 없습니다.")
        items = []
        for work in payload["results"][:25]:
            if not isinstance(work, dict):
                continue
            item = _paper_search_item(work)
            if not item["is_open_access"] or not item["pdf_url"]:
                continue
            item["category"] = category
            items.append(item)
        return items

    try:
        async with httpx.AsyncClient(timeout=18, trust_env=False) as client:
            batches = await asyncio.gather(
                *(fetch_topic(client, category, term) for category, term in RECOMMENDATION_TOPICS),
                return_exceptions=True,
            )
    except httpx.RequestError:
        raise HTTPException(status_code=502, detail="공개 논문 추천 서비스를 연결할 수 없습니다.")

    results: list[dict] = []
    seen: set[str] = set()
    failures = []
    for batch in batches:
        if isinstance(batch, BaseException):
            failures.append(batch)
            continue
        # Apply the per-topic limit only after removing papers already shown.
        results.extend(_unique_papers(batch, seen=seen, limit=3))

    if not results and failures:
        if any(isinstance(error, HTTPException) and error.status_code == 429 for error in failures):
            raise HTTPException(status_code=429, detail="공개 논문 검색 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.")
        raise HTTPException(status_code=502, detail="공개 논문 추천 목록을 불러오지 못했습니다.")
    if not results:
        raise HTTPException(status_code=502, detail="현재 추천할 수 있는 공개 PDF 논문이 없습니다.")

    ttl = PARTIAL_RECOMMENDATION_TTL_SECONDS if failures else RECOMMENDATION_CACHE_TTL_SECONDS
    _RECOMMENDATION_CACHE.update(results=results, expires_at=time.monotonic() + ttl, partial=bool(failures))
    return {
        "source": "OpenAlex",
        "results": results,
        "cached": False,
        "partial": bool(failures),
    }

@router.post("/download")
async def download_paper(
    payload: dict,
    authorization: str | None = Header(default=None),
) -> Response:
    token = _bearer_token(authorization)
    await _authenticated_user(token)
    url = payload.get("url")
    if not isinstance(url, str):
        raise HTTPException(status_code=422, detail="PDF URL을 입력해 주세요.")
    # HTTPX limits each individual read. Include DNS, redirects and all reads
    # in a single deadline so a slow source cannot keep the import open.
    try:
        data = await asyncio.wait_for(_download_external_pdf(url.strip()), timeout=DOWNLOAD_DEADLINE_SECONDS)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="PDF 다운로드 시간이 초과됐습니다. 다시 시도하거나 파일을 직접 추가해 주세요.")
    # Never cache the PDF or expose it in a public bucket: browser reuses its
    # existing authenticated private Storage upload and paper-metadata path.
    return Response(content=data, media_type="application/pdf", headers={"Cache-Control": "no-store"})
