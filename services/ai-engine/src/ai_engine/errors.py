class UnsupportedSourceError(ValueError):
    """The uploaded file extension is not one of the approved parsers."""

    def __init__(self, filename: str) -> None:
        super().__init__(f"Format de document non pris en charge : {filename}")
        self.filename = filename


class PageCountExceededError(ValueError):
    """Raised before per-page extraction when a PDF exceeds the configured page bound."""

    def __init__(self, *, page_count: int, max_pages: int) -> None:
        super().__init__(
            f"Le document contient {page_count} pages, ce qui dépasse la limite de {max_pages}."
        )
        self.page_count = page_count
        self.max_pages = max_pages
