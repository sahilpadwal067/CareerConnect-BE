const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const { PDFDocument } = require("pdf-lib");
const CFB = require("cfb");
const JSZip = require("jszip");
const { XMLValidator } = require("fast-xml-parser");

const UPLOADS_DIR = path.resolve(__dirname, "..", "uploads");
const MAX_RESUME_BYTES = 5 * 1024 * 1024;

const RESUME_TYPES = {
  ".pdf": ["application/pdf"],
  ".doc": ["application/msword"],
  ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
};

function resumeUploadError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function isSafeStoredFilename(filename) {
  return (
    typeof filename === "string" &&
    filename.length > 0 &&
    filename.length <= 120 &&
    filename === path.basename(filename) &&
    !filename.includes("\0") &&
    /^[A-Za-z0-9._-]+$/.test(filename)
  );
}

function resolveResumePath(filename) {
  if (!isSafeStoredFilename(filename)) {
    return null;
  }

  const resolved = path.resolve(UPLOADS_DIR, filename);
  const relative = path.relative(UPLOADS_DIR, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }

  return resolved;
}

function contentTypeForFilename(filename) {
  const ext = path.extname(filename).toLowerCase();
  return (RESUME_TYPES[ext] || [])[0] || "application/octet-stream";
}

function originalNameLooksSafe(originalname) {
  if (!originalname || typeof originalname !== "string") {
    return false;
  }
  if (originalname.includes("\0") || originalname.includes("..") || /[/\\]/.test(originalname)) {
    return false;
  }
  return true;
}

function fileMatchesResumeSignature(buffer, ext) {
  if (!buffer || buffer.length < 4) {
    return false;
  }

  if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return false;
  }

  if (ext === ".pdf") {
    return buffer.slice(0, 4).toString("latin1") === "%PDF";
  }

  if (ext === ".doc") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0 &&
      buffer[4] === 0xa1 &&
      buffer[5] === 0xb1 &&
      buffer[6] === 0x1a &&
      buffer[7] === 0xe1
    );
  }

  if (ext === ".docx") {
    const isZip =
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
      (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
    return isZip;
  }

  return false;
}

function validateDocxXml(xml, requiredRoot) {
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    return false;
  }
  const root = xml
    .replace(/^\uFEFF/, "")
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>\s*)?/, "")
    .replace(/^(?:<!--[\s\S]*?-->\s*)*/, "")
    .match(/^<([A-Za-z_][\w:.-]*)\b/);
  return Boolean(root && root[1].split(":").pop() === requiredRoot);
}

async function validatePdf(buffer) {
  if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-")) || !/%%EOF\s*$/.test(buffer.toString("latin1"))) {
    return false;
  }
  const document = await PDFDocument.load(buffer, { updateMetadata: false });
  return document.getPageCount() > 0;
}

function validateDoc(buffer) {
  const compound = CFB.read(buffer, { type: "buffer" });
  const wordDocument = CFB.find(compound, "WordDocument");
  if (!wordDocument || !wordDocument.content || wordDocument.content.length < 32) {
    return false;
  }

  const stream = Buffer.from(wordDocument.content);
  if (stream.readUInt16LE(0) !== 0xa5ec) {
    return false;
  }
  const nFib = stream.readUInt16LE(2);
  if (nFib < 0x00c1 || nFib > 0x00d9) {
    return false;
  }

  const csw = stream.readUInt16LE(32);
  const cslwOffset = 34 + csw * 2;
  if (cslwOffset + 4 > stream.length) {
    return false;
  }
  const cslw = stream.readUInt16LE(cslwOffset);
  const fcLcbCountOffset = cslwOffset + 2 + cslw * 4;
  if (cslw < 0x16 || fcLcbCountOffset + 2 > stream.length) {
    return false;
  }
  const fcLcbCount = stream.readUInt16LE(fcLcbCountOffset);
  return fcLcbCount >= 0x06 && fcLcbCountOffset + 2 + fcLcbCount * 8 <= stream.length;
}

async function validateDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  const maxExpandedBytes = 20 * 1024 * 1024;
  const expandedBytes = entries.reduce((total, entry) => {
    const size = entry._data?.uncompressedSize;
    return total + (Number.isInteger(size) ? size : maxExpandedBytes + 1);
  }, 0);
  if (entries.length > 500 || expandedBytes > maxExpandedBytes) {
    return false;
  }

  const checkedZip = await JSZip.loadAsync(buffer, { checkCRC32: true });

  const contentTypes = checkedZip.file("[Content_Types].xml");
  const relationships = checkedZip.file("_rels/.rels");
  const documentXml = checkedZip.file("word/document.xml");
  if (!contentTypes || !relationships || !documentXml) {
    return false;
  }

  const [typesText, relsText, documentText] = await Promise.all([
    contentTypes.async("string"),
    relationships.async("string"),
    documentXml.async("string"),
  ]);
  return (
    validateDocxXml(typesText, "Types") &&
    validateDocxXml(relsText, "Relationships") &&
    validateDocxXml(documentText, "document") &&
    typesText.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml") &&
    relsText.includes("http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument") &&
    relsText.includes('Target="word/document.xml"') &&
    documentText.includes("http://schemas.openxmlformats.org/wordprocessingml/2006/main") &&
    /<(?:[A-Za-z_][\w.-]*:)?body(?:\s|>)/.test(documentText)
  );
}

async function validateResumeStructure(buffer, ext) {
  try {
    if (ext === ".pdf") return await validatePdf(buffer);
    if (ext === ".doc") return validateDoc(buffer);
    if (ext === ".docx") return await validateDocx(buffer);
  } catch (_error) {
    return false;
  }
  return false;
}

async function assertStoredResumeIsValid(filePath, filename) {
  const ext = path.extname(filename).toLowerCase();
  if (!RESUME_TYPES[ext]) {
    throw resumeUploadError("Resume must be a PDF or Word document");
  }

  const buffer = await fs.promises.readFile(filePath);
  if (buffer.length === 0 || buffer.length > MAX_RESUME_BYTES) {
    throw resumeUploadError("Resume file is invalid");
  }

  if (!fileMatchesResumeSignature(buffer, ext) || !(await validateResumeStructure(buffer, ext))) {
    throw resumeUploadError("Resume file content does not match its type");
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(UPLOADS_DIR, { recursive: true }, (err) => cb(err, UPLOADS_DIR));
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!RESUME_TYPES[ext]) {
      return cb(resumeUploadError("Resume must be a PDF or Word document"));
    }
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_RESUME_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!originalNameLooksSafe(file.originalname)) {
      return cb(resumeUploadError("Invalid resume filename"));
    }

    const ext = path.extname(file.originalname).toLowerCase();
    const allowedMimes = RESUME_TYPES[ext];
    if (!allowedMimes || !allowedMimes.includes(file.mimetype)) {
      return cb(resumeUploadError("Resume must be a PDF or Word document"));
    }

    cb(null, true);
  },
});

module.exports = upload;
module.exports.UPLOADS_DIR = UPLOADS_DIR;
module.exports.MAX_RESUME_BYTES = MAX_RESUME_BYTES;
module.exports.resolveResumePath = resolveResumePath;
module.exports.contentTypeForFilename = contentTypeForFilename;
module.exports.assertStoredResumeIsValid = assertStoredResumeIsValid;
module.exports.fileMatchesResumeSignature = fileMatchesResumeSignature;
module.exports.validateResumeStructure = validateResumeStructure;
