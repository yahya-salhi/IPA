import asyncio
from pathlib import Path

import pytest
from fixtures import write_docx, write_minimal_pdf, write_xlsx

from ai_engine.errors import UnsupportedSourceError
from ai_engine.models import ElementKind, WarningCode, WarningSeverity
from ai_engine.parsers import parse_document, parse_docx, parse_pdf, parse_xlsx


def test_pdf_extraction_keeps_page_provenance(tmp_path: Path) -> None:
    path = write_minimal_pdf(tmp_path / "pdm.pdf", ["PDM Maintenance", "Duree 300 heures"])

    result = parse_pdf(path)

    assert result.page_count == 1
    text_elements = [element for element in result.elements if element.kind == ElementKind.TEXT]
    assert any("PDM Maintenance" in element.text for element in text_elements)
    assert all(element.location == "page 1" for element in text_elements)


def test_empty_pdf_page_is_flagged_not_dropped(tmp_path: Path) -> None:
    path = write_minimal_pdf(tmp_path / "vide.pdf", [])

    result = parse_pdf(path)

    assert result.elements == []
    assert any(
        warning.code == WarningCode.EMPTY_OR_SCANNED_PAGE
        and warning.severity == WarningSeverity.BLOCKING
        and warning.location == "page 1"
        for warning in result.warnings
    )


def test_docx_extraction_keeps_heading_path(tmp_path: Path) -> None:
    path = write_docx(tmp_path / "guide.docx")

    result = parse_docx(path)

    headings = [element for element in result.elements if element.kind == ElementKind.HEADING]
    assert [element.text for element in headings] == ["Module 1 Maintenance", "Sequence 1"]
    paragraphs = [element for element in result.elements if element.kind == ElementKind.TEXT]
    assert any(
        element.heading_path == ["Module 1 Maintenance", "Sequence 1"]
        and element.location.startswith("Module 1 Maintenance > Sequence 1 > ")
        for element in paragraphs
    )


def test_xlsx_extraction_keeps_sheet_and_cell_coordinates(tmp_path: Path) -> None:
    path = write_xlsx(tmp_path / "criteres.xlsx")

    result = parse_xlsx(path)

    tables = [element for element in result.elements if element.kind == ElementKind.TABLE]
    assert len(tables) == 1
    assert tables[0].location == "Competences!A1"
    assert tables[0].table is not None
    assert tables[0].table[0] == ["Code", "Description"]
    assert tables[0].table[1] == ["C01", "Diagnostiquer"]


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
