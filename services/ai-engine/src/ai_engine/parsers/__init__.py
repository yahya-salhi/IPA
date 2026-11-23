import asyncio
from pathlib import Path

from ..errors import UnsupportedSourceError
from ..models import ParsedDocument, SourceKind
from .docx import parse_docx
from .pdf import parse_pdf
from .xlsx import parse_xlsx

_KINDS_BY_EXTENSION = {
    ".pdf": SourceKind.PDF,
    ".docx": SourceKind.DOCX,
    ".xlsx": SourceKind.XLSX,
}


def source_kind(path: Path) -> SourceKind:
    kind = _KINDS_BY_EXTENSION.get(path.suffix.lower())
    if kind is None:
        raise UnsupportedSourceError(path.name)
    return kind


def _parse_sync(
    kind: SourceKind, path: Path, *, max_pages: int | None = None
) -> ParsedDocument:
    if kind == SourceKind.PDF:
        return parse_pdf(path, max_pages=max_pages)
    if kind == SourceKind.DOCX:
        return parse_docx(path)
    return parse_xlsx(path)


async def parse_document(path: Path, *, max_pages: int | None = None) -> ParsedDocument:
    """CPU-bound parsing runs in the worker pool, never blocking the event loop."""
    return await asyncio.to_thread(
        _parse_sync, source_kind(path), path, max_pages=max_pages
    )


__all__ = ["parse_document", "parse_docx", "parse_pdf", "parse_xlsx", "source_kind"]
