/**
 * Where a document's .docx goes, and the mark that tells a .docx rex-docx wrote from one it did not.
 *
 * The mark is the .docx's zip comment, the last field of the zip's end-of-central-directory record
 * (signature 0x06054b50, eight fields, then a 2-byte comment length; 22 bytes without the comment). Word
 * and other readers ignore it, and Word drops it when it saves the file again.
 */

import { closeSync, constants, copyFileSync, existsSync, fstatSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

const MARK = Buffer.from("Written by rex-docx", "latin1");
const END_SIGNATURE = 0x06054b50;
const END_SIZE = 22;

export function outputPath(tsx: string): string {
  const stem = join(dirname(tsx), basename(tsx, extname(tsx)));
  const docx = `${stem}.docx`;
  return existsSync(docx) && !isMarked(docx) ? `${stem}.edited.docx` : docx;
}

export function saveCopy({ from, to }: { readonly from: string; readonly to: string }): string {
  if (!existsSync(from)) throw new Error(`${from} has not been written yet: the document has not rendered`);
  if (!statSync(to, { throwIfNoEntry: false })?.isDirectory()) {
    copyFileSync(from, to);
    return to;
  }
  const extension = extname(from);
  const stem = basename(from, extension);
  for (let n = 0; ; n++) {
    const path = join(to, n === 0 ? `${stem}${extension}` : `${stem} (${n})${extension}`);
    try {
      copyFileSync(from, path, constants.COPYFILE_EXCL);
      return path;
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
}

export function writeDocument(path: string, docx: Uint8Array): void {
  writeFileSync(path, mark(Buffer.from(docx)));
}

function mark(zip: Buffer): Buffer {
  const end = zip.length - END_SIZE;
  if (end < 0 || zip.readUInt32LE(end) !== END_SIGNATURE || zip.readUInt16LE(end + END_SIZE - 2) !== 0) {
    throw new Error("the rendered document does not end with a comment-free zip record");
  }
  const marked = Buffer.concat([zip, MARK]);
  marked.writeUInt16LE(MARK.length, end + END_SIZE - 2);
  return marked;
}

function isMarked(path: string): boolean {
  const tail = readTail(path, END_SIZE + MARK.length);
  if (tail.length < END_SIZE + MARK.length) return false;
  return (
    tail.readUInt32LE(0) === END_SIGNATURE &&
    tail.readUInt16LE(END_SIZE - 2) === MARK.length &&
    tail.subarray(END_SIZE).equals(MARK)
  );
}

function readTail(path: string, length: number): Buffer {
  const descriptor = openSync(path, "r");
  try {
    const size = fstatSync(descriptor).size;
    const tail = Buffer.alloc(Math.min(length, size));
    readSync(descriptor, tail, 0, tail.length, size - tail.length);
    return tail;
  } finally {
    closeSync(descriptor);
  }
}
