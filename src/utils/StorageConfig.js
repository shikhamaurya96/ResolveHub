import fs from "fs/promises";
import { v2 as cloudinary } from "cloudinary";
import { ApiError } from "./ApiError.js";

// Runs when this module is first imported; src/index.js loads .env before that.
cloudinary.config({
  cloud_name: process.env.CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const isConfigured = () =>
  Boolean(process.env.CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

const removeLocalFile = async (localFilePath) => {
  if (localFilePath) await fs.rm(localFilePath, { force: true });
};

// Uploads a file saved by multer, then always deletes the local copy.
// Returns Cloudinary's result (secure_url, public_id, ...) or throws an ApiError.
const uploadFile = async (localFilePath, options = {}) => {
  if (!localFilePath) throw new ApiError(400, "No file provided");

  try {
    if (!isConfigured()) throw new ApiError(500, "Cloud storage is not configured");

    return await cloudinary.uploader.upload(localFilePath, {
      resource_type: "auto",
      folder: "resolvehub",
      ...options,
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    console.error("Cloudinary upload failed:", error?.message ?? error);
    throw new ApiError(500, "File upload failed on cloud");
  } finally {
    await removeLocalFile(localFilePath);
  }
};

// Best effort: a failed cleanup is logged but never fails the request.
const deleteFile = async (publicId, resourceType = "image") => {
  if (!publicId) return null;
  try {
    // invalidate: also purge the CDN copy, otherwise the old URL keeps serving for a while.
    return await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
  } catch (error) {
    console.error(`Cloudinary delete failed for ${publicId}:`, error?.message ?? error);
    return null;
  }
};

export { uploadFile, deleteFile, removeLocalFile };
export default uploadFile;
