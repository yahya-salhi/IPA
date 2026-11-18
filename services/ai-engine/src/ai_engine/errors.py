class UnsupportedSourceError(ValueError):
    """The uploaded file extension is not one of the approved parsers."""

    def __init__(self, filename: str) -> None:
        super().__init__(f"Format de document non pris en charge : {filename}")
        self.filename = filename
