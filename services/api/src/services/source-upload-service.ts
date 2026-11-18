import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceCategory } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { logAuditEvent } from "./audit-service.js";
import {
  createSourceDocument,
  replaceSourceDocument,
  type SourceDocumentRecord,
} from "./curriculum-service.js";

export interface StoreUploadedSourceInput {
  subjectId: string;
  category: SourceCategory;
  originalFilename: string;
  mimeType: string;
  buffer: Buffer;
  extension: string;
  storageRoot: string;
  uploadedBy: string;
}

/** Writes the original under a generated key, then records its hash and version. */
export async function storeUploadedSource(
  db: Db,
  input: StoreUploadedSourceInput,
): Promise<SourceDocumentRecord> {
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const storageKey = `${randomUUID()}${input.extension}`;
  const directory = path.join(input.storageRoot, "sources");
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, storageKey);
  await writeFile(target, input.buffer, { flag: "wx" });

  try {
    const record = await createSourceDocument(db, {
      subjectId: input.subjectId,
      category: input.category,
      title: input.originalFilename,
      originalFilename: input.originalFilename,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.length,
      sha256,
      storageKey,
      uploadedBy: input.uploadedBy,
    });
    await logAuditEvent(db, {
      actorId: input.uploadedBy,
      action: "source_document_uploaded",
      targetType: "source_document",
      targetId: record.id,
      metadata: {
        sha256,
        category: input.category,
        versionNumber: record.versionNumber,
      },
    });
    return record;
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}

/** Stores a replacement original as a new source version; earlier versions stay intact. */
export async function storeSourceReplacement(
  db: Db,
  input: {
    documentId: string;
    mimeType: string;
    buffer: Buffer;
    extension: string;
    storageRoot: string;
    uploadedBy: string;
  },
): Promise<SourceDocumentRecord> {
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const storageKey = `${randomUUID()}${input.extension}`;
  const directory = path.join(input.storageRoot, "sources");
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, storageKey);
  await writeFile(target, input.buffer, { flag: "wx" });

  try {
    const record = await replaceSourceDocument(db, {
      documentId: input.documentId,
      storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.length,
      sha256,
    });
    await logAuditEvent(db, {
      actorId: input.uploadedBy,
      action: "source_document_uploaded",
      targetType: "source_document",
      targetId: record.id,
      metadata: {
        sha256,
        versionNumber: record.versionNumber,
        replacesDocumentId: input.documentId,
      },
    });
    return record;
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}
