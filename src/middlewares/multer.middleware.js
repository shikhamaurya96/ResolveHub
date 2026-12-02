import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { ApiError } from "../utils/ApiError.js";

// Files land here first and are deleted once they have been pushed to Cloudinary
// (see utils/StorageConfig.js) or when the request fails (see error.middleware.js).
// Resolved from this file's location (ES modules have no __dirname), so it is always
// <project>/public/temp no matter which directory the server is started from.
const tempDir = fileURLToPath(new URL("../../public/temp", import.meta.url));
fs.mkdirSync(tempDir, { recursive: true });

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, tempDir);
  },
  // Random name so uploads never collide or overwrite each other; keep the extension.
  filename: function (req, file, cb) {
    crypto.randomBytes(16, function (err, raw) {
      if (err) return cb(err);
      cb(null, `${file.fieldname}-${raw.toString("hex")}${path.extname(file.originalname).toLowerCase()}`);
    });
  },
});

const limits = {
  fileSize: MAX_FILE_SIZE,
  files: 1, // Maximum 1 file
};

const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const imageFileFilter = (req, file, cb) => {
  if (IMAGE_MIME_TYPES.includes(file.mimetype)) return cb(null, true);
  cb(
    new ApiError(400, "Only JPEG, PNG, WEBP or GIF images are allowed", [
      { field: file.fieldname, message: "unsupported file type" },
    ])
  );
};

// Any file type, e.g. ticket attachments: upload.single("attachment")
const upload = multer({ storage, limits });

// Images only, e.g. avatars: uploadImage.single("avatar")
const uploadImage = multer({ storage, limits, fileFilter: imageFileFilter });

export { upload, uploadImage, MAX_FILE_SIZE };
export default upload;
