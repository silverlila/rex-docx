/** Where a document's .docx goes, and the mark that tells a .docx rex-docx wrote from one it did not.
 *
 *  `<stem>.tsx` renders to `<stem>.docx`, unless a `<stem>.docx` is already there that rex-docx did not
 *  write: the original a converted module came from, or an output someone has since saved from Word.
 *  Then it renders to `<stem>.edited.docx`, so that file is never overwritten.
 *
 *  The mark is the .docx's zip comment. A .docx is a zip archive, and a zip ends with a record whose
 *  last field is a comment of any length; Word and other readers ignore it, and Word drops it when it
 *  saves the file again. */

import { closeSync, constants, copyFileSync, existsSync, fstatSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

const MARK = Buffer.from("Written by rex-docx", "latin1");
/** The end-of-central-directory record: signature, eight fields, then the comment's length (2 bytes). */
const END_SIGNATURE = 0x06054b50;
const END_SIZE = 22;

export function outputPath(tsx: string): string {
  const stem = join(dirname(tsx), basename(tsx, extname(tsx)));
  const docx = `${stem}.docx`;
  return existsSync(docx) && !isMarked(docx) ? `${stem}.edited.docx` : docx;
}

/** Copies the document at `from` to `to`, replacing a file there; or, when `to` is a directory, into it
 *  under its own name, or as `<stem> (N).docx` when that name is taken, as a browser saves a download.
 *  Returns the path written. */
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

/** Writes the rendered document to `path`, marked as written by rex-docx. */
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
