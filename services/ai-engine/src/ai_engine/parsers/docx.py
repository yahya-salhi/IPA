from pathlib import Path

from docx import Document

from ..models import (
    PARSER_VERSION,
    ElementKind,
    ParsedDocument,
    ParsedElement,
    SourceKind,
)


def parse_docx(path: Path) -> ParsedDocument:
    """Extracts paragraphs with their heading path as the provenance location."""
    document = Document(str(path))
    elements: list[ParsedElement] = []
    headings: list[str] = []

    for index, paragraph in enumerate(document.paragraphs, start=1):
        text = paragraph.text.strip()
        if not text:
            continue
        style = paragraph.style.name if paragraph.style is not None else ""
        if style.lower().startswith("heading"):
            headings = [*headings, text]
            elements.append(
                ParsedElement(
                    kind=ElementKind.HEADING,
                    text=text,
                    location=" > ".join(headings),
                    heading_path=list(headings),
                )
            )
        else:
            elements.append(
                ParsedElement(
                    kind=ElementKind.TEXT,
                    text=text,
                    location=" > ".join([*headings, f"paragraph {index}"]),
                    heading_path=list(headings),
                )
            )

    return ParsedDocument(
        kind=SourceKind.DOCX,
        parser_version=PARSER_VERSION,
        elements=elements,
        warnings=[],
    )
