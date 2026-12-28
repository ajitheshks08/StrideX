import multer from 'multer';
import { getImageFileName, imageFileFilter } from '../utils/imageFile.js';

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'public/images');
  },
  filename: (req, file, cb) => {
    cb(null, getImageFileName(file, 'profile-'));
  }
});

const upload = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 2 * 1024 * 1024 } // 2MB max
});

export default upload;