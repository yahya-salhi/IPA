from enum import Enum

from pydantic import BaseModel, ConfigDict, Field

PARSER_VERSION = "1.0.0"


class SourceKind(str, Enum):
    PDF = "pdf"
    DOCX = "docx"
    XLSX = "xlsx"


class ElementKind(str, Enum):
    TEXT = "text"
    TABLE = "table"
    HEADING = "heading"


class WarningSeverity(str, Enum):
    BLOCKING = "blocking"
    WARNING = "warning"


class WarningCode(str, Enum):
    EMPTY_PAGE = "empty_page"
    EMPTY_OR_SCANNED_PAGE = "empty_or_scanned_page"
    MALFORMED_PAGE = "malformed_page"


class ParsedElement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: ElementKind
    text: str
    location: str = Field(min_length=1)
    heading_path: list[str] = Field(default_factory=list)
    table: list[list[str]] | None = None


class ExtractionWarning(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: WarningCode
    severity: WarningSeverity
    message: str
    location: str | None = None


class ParsedDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: SourceKind
    parser_version: str = Field(min_length=1)
    elements: list[ParsedElement]
    warnings: list[ExtractionWarning]
    page_count: int = 0
