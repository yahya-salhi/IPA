from pathlib import Path

from openpyxl import load_workbook

from ..models import (
    PARSER_VERSION,
    ElementKind,
    ParsedDocument,
    ParsedElement,
    SourceKind,
)


def parse_xlsx(path: Path) -> ParsedDocument:
    """Extracts each sheet as one table, located by sheet name and first cell."""
    workbook = load_workbook(path, data_only=True)
    elements: list[ParsedElement] = []

    for sheet in workbook.worksheets:
        rows = [
            ["" if cell.value is None else str(cell.value) for cell in row]
            for row in sheet.iter_rows()
        ]
        elements.append(
            ParsedElement(
                kind=ElementKind.TABLE,
                text="",
                location=f"{sheet.title}!A1",
                table=rows,
            )
        )

    return ParsedDocument(
        kind=SourceKind.XLSX,
        parser_version=PARSER_VERSION,
        elements=elements,
        warnings=[],
    )
