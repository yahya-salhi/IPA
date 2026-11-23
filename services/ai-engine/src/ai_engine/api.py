from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import FastAPI, HTTPException, Query, Request

from .errors import PageCountExceededError, UnsupportedSourceError
from .models import ParsedDocument
from .parsers import parse_document

app = FastAPI(title="IPA AI Engine", version="0.0.0")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/parse")
async def parse_endpoint(
    request: Request,
    filename: str = Query(min_length=1),
    max_pages: int | None = Query(default=None, ge=1),
) -> ParsedDocument:
    """Parses raw document bytes. Called only by the Express API, never by the browser."""
    payload = await request.body()
    safe_name = Path(filename).name
    with TemporaryDirectory() as directory:
        path = Path(directory) / safe_name
        path.write_bytes(payload)
        try:
            return await parse_document(path, max_pages=max_pages)
        except PageCountExceededError as error:
            raise HTTPException(
                status_code=413,
                detail={
                    "code": "PAGE_COUNT_EXCEEDED",
                    "page_count": error.page_count,
                    "max_pages": error.max_pages,
                },
            ) from error
        except UnsupportedSourceError as error:
            raise HTTPException(status_code=415, detail=str(error)) from error
