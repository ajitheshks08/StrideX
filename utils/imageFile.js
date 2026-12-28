import fs from 'fs';
import sharp from 'sharp';
import { COMMON_ERRORS } from './errorConstants.js';

// The saved extension comes from this list, never from the uploaded file name
const IMAGE_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const IMAGE_FORMATS = ['jpeg', 'png', 'webp'];

const createImageError = (message) => {
  const err = new Error(message);
  err.isImageValidationError = true;
  return err;
};

export const getImageFileName = (file, prefix = '') =>
  `${prefix}${Date.now()}-${Math.round(Math.random() * 1e9)}${IMAGE_EXTENSIONS[file.mimetype]}`;

export const imageFileFilter = (req, file, cb) => {
  if (IMAGE_EXTENSIONS[file.mimetype]) {
    return cb(null, true);
  }
  return cb(createImageError(COMMON_ERRORS.INVALID_IMAGE_TYPE), false);
};

const isRealImage = async (file) => {
  try {
    const { format } = await sharp(await fs.promises.readFile(file.path)).metadata();
    return IMAGE_FORMATS.includes(format);
  } catch {
    return false;
  }
};

// Runs after multer: checks the file content, not just the type sent by the browser
export const verifyUploadedImages = async (req, res, next) => {
  const files = [...(Array.isArray(req.files) ? req.files : []), req.file].filter(Boolean);
  const results = await Promise.all(files.map(isRealImage));
  if (results.every(Boolean)) return next();

  files.forEach((file) => fs.unlink(file.path, () => {}));
  return next(createImageError(COMMON_ERRORS.INVALID_IMAGE_TYPE));
};
