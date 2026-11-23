from pathlib import Path

import pdfplumber
from pdfminer.pdfparser import PDFSyntaxError

from ..errors import PageCountExceededError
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


def classify_page_state(
    *, has_text: bool, has_tables: bool, has_images: bool
) -> WarningCode | None:
    """Distinguishes an image-only page from a genuinely empty page."""
    if has_text or has_tables:
        return None
    if has_images:
        return WarningCode.EMPTY_OR_SCANNED_PAGE
    return WarningCode.EMPTY_PAGE


def parse_pdf(path: Path, *, max_pages: int | None = None) -> ParsedDocument:
    """Extracts page-level text and tables; unusable pages are flagged, not dropped."""
    elements: list[ParsedElement] = []
    warnings: list[ExtractionWarning] = []
    page_count = 0

    with pdfplumber.open(path) as pdf:
        total_pages = len(pdf.pages)
        if max_pages is not None and total_pages > max_pages:
            raise PageCountExceededError(page_count=total_pages, max_pages=max_pages)

        for number, page in enumerate(pdf.pages, start=1):
            page_count += 1
            location = f"page {number}"
            try:
                text = (page.extract_text() or "").strip()
                tables = page.extract_tables() or []
                images = page.images or []
            except (PDFSyntaxError, ValueError, TypeError) as error:
                warnings.append(
                    ExtractionWarning(
                        code=WarningCode.MALFORMED_PAGE,
                        severity=WarningSeverity.BLOCKING,
                        message=f"Cette page est illisible : {error}",
                        location=location,
                    )
                )
                continue

            code = classify_page_state(
                has_text=bool(text), has_tables=bool(tables), has_images=bool(images)
            )
            if code is not None:
                warnings.append(
                    ExtractionWarning(
                        code=code,
                        severity=WarningSeverity.BLOCKING,
                        message="Cette page ne contient pas de texte exploitable.",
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
