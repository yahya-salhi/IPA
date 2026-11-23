"""Synthetic documents built with the installed parsers' own libraries — no binary fixtures."""

from pathlib import Path

from docx import Document
from openpyxl import Workbook


def _escape_pdf_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def write_minimal_pdf(path: Path, lines: list[str]) -> Path:
    """Writes a one-page PDF with Helvetica text using raw PDF syntax (no extra dependency)."""
    return write_multipage_pdf(path, [lines])


def write_multipage_pdf(path: Path, pages: list[list[str]]) -> Path:
    """Writes a multi-page PDF with Helvetica text using raw PDF syntax (no extra dependency)."""
    if not pages:
        pages = [[]]
    page_count = len(pages)
    # Object 1: Catalog, Object 2: Pages, Object 3: Font F1, then 2 objects per page (Page + Stream)
    page_obj_ids = [4 + i * 2 for i in range(page_count)]
    kids = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode("ascii"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for index, lines in enumerate(pages):
        page_id = 4 + index * 2
        stream_id = page_id + 1
        operators = (
            "BT /F1 12 Tf 50 750 Td 14 TL "
            + " ".join(f"({_escape_pdf_text(line)}) Tj T*" for line in lines)
            + " ET"
        )
        stream = operators.encode("latin-1")
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {stream_id} 0 R >>".encode("ascii")
        )
        objects.append(
            b"<< /Length "
            + str(len(stream)).encode("ascii")
            + b" >>\nstream\n"
            + stream
            + b"\nendstream"
        )

    output = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode("ascii"))
        output.extend(body)
        output.extend(b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets:
        output.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    path.write_bytes(output)
    return path


def write_docx(path: Path) -> Path:
    document = Document()
    document.add_heading("Module 1 Maintenance", level=1)
    document.add_paragraph("Objectif : diagnostiquer un poste.")
    document.add_heading("Sequence 1", level=2)
    document.add_paragraph("Contenu de la sequence.")
    document.save(path)
    return path


def write_xlsx(path: Path) -> Path:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Competences"
    sheet["A1"] = "Code"
    sheet["B1"] = "Description"
    sheet["A2"] = "C01"
    sheet["B2"] = "Diagnostiquer"
    workbook.save(path)
    return path
