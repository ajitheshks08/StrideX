import multer from 'multer';
import {
  COMMON_ERRORS,
  HTTP_STATUS,
  UI_LABELS
} from '../utils/errorConstants.js';

const wantsJson = (req) =>
  req.xhr ||
  (req.headers.accept && req.headers.accept.includes('application/json')) ||
  req.headers['x-requested-with'] === 'XMLHttpRequest';

// 1. Catch-All 404 Handler (Unmatched Routes)
export const notFoundHandler = (req, res, next) => {
  if (wantsJson(req)) {
    return res.status(HTTP_STATUS.NOT_FOUND).json({
      success: false,
      message: COMMON_ERRORS.PAGE_NOT_FOUND
    });
  }

  const isAdminRoute = req.originalUrl.startsWith('/admin');

  return res.status(HTTP_STATUS.NOT_FOUND).render('404', {
    title: UI_LABELS.NOT_FOUND_TITLE,
    message: COMMON_ERRORS.notFoundRoute(req.originalUrl),
    backUrl: isAdminRoute ? '/admin/users' : '/',
    backLabel: isAdminRoute ? UI_LABELS.BACK_TO_ADMIN : UI_LABELS.RETURN_TO_HOME
  });
};

// 2. Global Error Handler (Handles Multer Image Validation + 500 Server Errors)
export const errorHandler = (err, req, res, next) => {
  console.error('Server Error:', err.stack || err.message);

  const isAdminRoute = req.originalUrl.startsWith('/admin');

  // Handle Multer & Image File Type Validation Errors with 400 Bad Request
  if (err instanceof multer.MulterError || err.name === 'MulterError' || err.isImageValidationError) {
    const uploadMsg =
      err.code === 'LIMIT_FILE_SIZE'
        ? COMMON_ERRORS.FILE_TOO_LARGE
        : err.code === 'LIMIT_FILE_COUNT'
        ? COMMON_ERRORS.TOO_MANY_FILES
        : err.message || COMMON_ERRORS.INVALID_IMAGE_UPLOAD;

    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: uploadMsg });
    }

    if (req.session) {
      req.session.errorMessage = uploadMsg;
    }
    return res.status(HTTP_STATUS.BAD_REQUEST).redirect(isAdminRoute ? '/admin/products' : '/profile/edit');
  }

  const statusCode = err.status || err.statusCode || HTTP_STATUS.SERVER_ERROR;
  const message =
    process.env.NODE_ENV === 'production' && statusCode >= HTTP_STATUS.SERVER_ERROR
      ? COMMON_ERRORS.UNEXPECTED_SERVER_ERROR
      : err.message || COMMON_ERRORS.GENERIC_ERROR;

  if (wantsJson(req)) {
    return res.status(statusCode).json({
      success: false,
      message
    });
  }

  return res.status(statusCode).render('500', {
    statusCode,
    title: UI_LABELS.SERVER_ERROR_TITLE,
    message,
    backUrl: isAdminRoute ? '/admin/users' : '/',
    backLabel: isAdminRoute ? UI_LABELS.BACK_TO_ADMIN : UI_LABELS.RETURN_TO_HOME
  });
};