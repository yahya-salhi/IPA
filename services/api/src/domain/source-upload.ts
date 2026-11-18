import path from "node:path";
import { sourceCategorySchema, type ErrorDetail, type SourceCategory } from "@ipa/contracts";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export type UploadValidation =
  | { ok: true; category: SourceCategory; extension: string }
  | {
      ok: false;
      status: 400 | 413;
      code: "VALIDATION_FAILED" | "UPLOAD_TOO_LARGE";
      message: string;
      details: ErrorDetail[];
    };

function rejected(details: ErrorDetail[]): UploadValidation {
  return {
    ok: false,
    status: 400,
    code: "VALIDATION_FAILED",
    message: "Données invalides - vérifiez les champs indiqués.",
    details,
  };
}

/** Pure boundary checks: category, extension, MIME, magic bytes and size (spec4 §13.3). */
export function validateSourceUpload(input: {
  category: string;
  filename: string;
  mimeType: string;
  size: number;
  maxBytes: number;
  firstBytes: Buffer;
}): UploadValidation {
  const details: ErrorDetail[] = [];
  const category = sourceCategorySchema.safeParse(input.category);
  if (!category.success) {
    details.push({ field: "category", message: "Catégorie de document invalide." });
  }

  const filename = path.basename(input.filename);
  if (filename !== input.filename || filename === "." || filename === "..") {
    details.push({ field: "filename", message: "Le nom de fichier est invalide." });
  }
  const extension = path.extname(filename).toLowerCase();
  const expectedMime = MIME_BY_EXTENSION[extension];
  if (!expectedMime) {
    details.push({
      field: "filename",
      message: "Seuls les documents PDF, DOCX et XLSX sont acceptés.",
    });
  } else if (input.mimeType !== expectedMime) {
    details.push({
      field: "mimeType",
      message: "Le type du fichier ne correspond pas à son extension.",
    });
  }

  if (input.size === 0) {
    details.push({ field: "file", message: "Le fichier est vide." });
  }
  const isPdf =
    extension === ".pdf" && input.firstBytes.subarray(0, 5).toString("latin1") === "%PDF-";
  const isZip =
    (extension === ".docx" || extension === ".xlsx") &&
    input.firstBytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (input.size > 0 && expectedMime && !isPdf && !isZip) {
    details.push({
      field: "file",
      message: "Le contenu du fichier ne correspond pas à son extension.",
    });
  }

  if (details.length > 0 || !category.success) return rejected(details);
  if (input.size > input.maxBytes) {
    return {
      ok: false,
      status: 413,
      code: "UPLOAD_TOO_LARGE",
      message: "Le fichier dépasse la taille autorisée.",
      details: [],
    };
  }
  return { ok: true, category: category.data, extension };
}
