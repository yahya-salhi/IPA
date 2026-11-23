import asyncio
from pathlib import Path

import pdfplumber.page
import pytest
from fastapi import HTTPException
from fixtures import write_docx, write_minimal_pdf, write_multipage_pdf, write_xlsx
from starlette.requests import Request

from ai_engine.api import parse_endpoint
from ai_engine.errors import PageCountExceededError, UnsupportedSourceError
from ai_engine.models import ElementKind, SourceKind, WarningCode, WarningSeverity
from ai_engine.parsers import parse_document, parse_docx, parse_pdf, parse_xlsx
from ai_engine.parsers.pdf import classify_page_state


def _make_request(payload: bytes) -> Request:
    sent = False

    async def receive() -> dict[str, object]:
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": payload, "more_body": False}

    return Request({"type": "http", "method": "POST", "path": "/parse", "headers": []}, receive)


def test_pdf_extraction_keeps_page_provenance(tmp_path: Path) -> None:
    path = write_minimal_pdf(tmp_path / "pdm.pdf", ["PDM Maintenance", "Duree 300 heures"])

    result = parse_pdf(path)

    assert result.page_count == 1
    text_elements = [element for element in result.elements if element.kind == ElementKind.TEXT]
    assert any("PDM Maintenance" in element.text for element in text_elements)
    assert all(element.location == "page 1" for element in text_elements)


def test_pdf_rejects_over_max_pages_before_per_page_extraction(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = write_multipage_pdf(
        tmp_path / "long.pdf",
        [["Page 1"], ["Page 2"], ["Page 3"]],
    )

    within = parse_pdf(path, max_pages=3)
    assert within.page_count == 3

    def fail_if_extracted(_self: object) -> str:
        raise AssertionError("extract_text ne doit pas être appelé au-delà de max_pages")

    monkeypatch.setattr(pdfplumber.page.Page, "extract_text", fail_if_extracted)
    with pytest.raises(PageCountExceededError) as exc_info:
        parse_pdf(path, max_pages=2)
    assert exc_info.value.page_count == 3
    assert exc_info.value.max_pages == 2


def test_parse_endpoint_returns_413_when_pdf_exceeds_max_pages(tmp_path: Path) -> None:
    path = write_multipage_pdf(tmp_path / "trop-long.pdf", [["P1"], ["P2"], ["P3"]])
    request = _make_request(path.read_bytes())

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(parse_endpoint(request, filename="trop-long.pdf", max_pages=2))
    assert exc_info.value.status_code == 413
    assert exc_info.value.detail == {
        "code": "PAGE_COUNT_EXCEEDED",
        "page_count": 3,
        "max_pages": 2,
    }


def test_empty_pdf_page_is_flagged_not_dropped(tmp_path: Path) -> None:
    path = write_minimal_pdf(tmp_path / "vide.pdf", [])

    result = parse_pdf(path)

    assert result.elements == []
    assert any(
        warning.code == WarningCode.EMPTY_PAGE
        and warning.severity == WarningSeverity.BLOCKING
        and warning.location == "page 1"
        for warning in result.warnings
    )


def test_page_state_classification_distinguishes_empty_scanned_and_usable() -> None:
    assert (
        classify_page_state(has_text=False, has_tables=False, has_images=False)
        == WarningCode.EMPTY_PAGE
    )
    assert (
        classify_page_state(has_text=False, has_tables=False, has_images=True)
        == WarningCode.EMPTY_OR_SCANNED_PAGE
    )
    assert classify_page_state(has_text=True, has_tables=False, has_images=True) is None


def test_docx_extraction_keeps_heading_path_and_is_unaffected_by_max_pages(
    tmp_path: Path,
) -> None:
    path = write_docx(tmp_path / "guide.docx")

    result = parse_docx(path)
    assert result.kind == SourceKind.DOCX
    assert result.page_count == 0

    headings = [element for element in result.elements if element.kind == ElementKind.HEADING]
    assert [element.text for element in headings] == ["Module 1 Maintenance", "Sequence 1"]
    paragraphs = [element for element in result.elements if element.kind == ElementKind.TEXT]
    assert any(
        element.heading_path == ["Module 1 Maintenance", "Sequence 1"]
        and element.location.startswith("Module 1 Maintenance > Sequence 1 > ")
        for element in paragraphs
    )

    via_endpoint = asyncio.run(
        parse_endpoint(_make_request(path.read_bytes()), filename="guide.docx", max_pages=1)
    )
    assert via_endpoint.kind == SourceKind.DOCX
    assert via_endpoint.page_count == 0


def test_xlsx_extraction_keeps_sheet_coordinates_and_is_unaffected_by_max_pages(
    tmp_path: Path,
) -> None:
    path = write_xlsx(tmp_path / "criteres.xlsx")

    result = parse_xlsx(path)
    assert result.kind == SourceKind.XLSX
    assert result.page_count == 0

    tables = [element for element in result.elements if element.kind == ElementKind.TABLE]
    assert len(tables) == 1
    assert tables[0].location == "Competences!A1"
    assert tables[0].table is not None
    assert tables[0].table[0] == ["Code", "Description"]
    assert tables[0].table[1] == ["C01", "Diagnostiquer"]

    via_endpoint = asyncio.run(
        parse_endpoint(_make_request(path.read_bytes()), filename="criteres.xlsx", max_pages=1)
    )
    assert via_endpoint.kind == SourceKind.XLSX
    assert via_endpoint.page_count == 0


def test_dispatcher_rejects_unsupported_extension(tmp_path: Path) -> None:
    path = tmp_path / "source.txt"
    path.write_text("pas un document", encoding="utf-8")

    with pytest.raises(UnsupportedSourceError):
        asyncio.run(parse_document(path))


def test_dispatcher_runs_parsing_off_the_event_loop(tmp_path: Path) -> None:
    path = write_xlsx(tmp_path / "plan.xlsx")

    result = asyncio.run(parse_document(path))

    assert result.elements
    assert all(element.location for element in result.elements)
