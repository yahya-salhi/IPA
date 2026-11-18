from pathlib import Path

import pdfplumber

from ..models import (
    PARSER_VERSION,
    ElementKind,
    ExtractionWarning,
    ParsedDocument,
    ParsedElement,
    SourceKind,
    WarningCode,
    WarningSeverity,
)


def parse_pdf(path: Path) -> ParsedDocument:
    """Extracts page-level text and tables; empty or scanned pages are flagged, not dropped."""
    elements: list[ParsedElement] = []
    warnings: list[ExtractionWarning] = []
    page_count = 0

    with pdfplumber.open(path) as pdf:
        for number, page in enumerate(pdf.pages, start=1):
            page_count += 1
            location = f"page {number}"
            text = (page.extract_text() or "").strip()
            tables = page.extract_tables() or []

            if not text and not tables:
                warnings.append(
                    ExtractionWarning(
                        code=WarningCode.EMPTY_OR_SCANNED_PAGE,
                        severity=WarningSeverity.BLOCKING,
                        message="Cette page est vide ou scannée : fournir un document texte.",
                        location=location,
                    )
                )
                continue

            if text:
                elements.append(ParsedElement(kind=ElementKind.TEXT, text=text, location=location))
            for index, table in enumerate(tables, start=1):
                rows = [[cell if cell is not None else "" for cell in row] for row in table]
                elements.append(
                    ParsedElement(
                        kind=ElementKind.TABLE,
                        text="",
                        location=f"{location} table {index}",
                        table=rows,
                    )
                )

    return ParsedDocument(
        kind=SourceKind.PDF,
        parser_version=PARSER_VERSION,
        elements=elements,
        warnings=warnings,
        page_count=page_count,
    )
