import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceCategory } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  createSourceDocument,
  replaceSourceDocument,
  type SourceDocumentRecord,
} from "./curriculum-service.js";
import { assertSourceAccess, assertSubjectAccess } from "./subject-access.js";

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

/** Writes the original under a generated key after authorization, then records DB + audit atomically. */
export async function storeUploadedSource(
  db: Db,
  input: StoreUploadedSourceInput,
): Promise<SourceDocumentRecord> {
  await assertSubjectAccess(db, input.uploadedBy, input.subjectId);
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const storageKey = `${randomUUID()}${input.extension}`;
  const directory = path.join(input.storageRoot, "sources");
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, storageKey);
  await writeFile(target, input.buffer, { flag: "wx" });

  try {
    return await createSourceDocument(db, {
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
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}

/** Stores a replacement original after authorization; DB, draft invalidation and audit commit together. */
export async function storeSourceReplacement(
  db: Db,
  input: {
    documentId: string;
    category: SourceCategory;
    originalFilename: string;
    mimeType: string;
    buffer: Buffer;
    extension: string;
    storageRoot: string;
    uploadedBy: string;
  },
): Promise<SourceDocumentRecord> {
  await assertSourceAccess(db, input.uploadedBy, input.documentId);
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const storageKey = `${randomUUID()}${input.extension}`;
  const directory = path.join(input.storageRoot, "sources");
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, storageKey);
  await writeFile(target, input.buffer, { flag: "wx" });

  try {
    return await replaceSourceDocument(db, {
      documentId: input.documentId,
      category: input.category,
      originalFilename: input.originalFilename,
      storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.buffer.length,
      sha256,
      requestedBy: input.uploadedBy,
    });
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  }
}
