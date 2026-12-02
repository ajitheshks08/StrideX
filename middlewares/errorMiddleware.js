import multer from 'multer';

const wantsJson = (req) =>
  req.xhr ||
  (req.headers.accept && req.headers.accept.includes('application/json')) ||
  req.headers['x-requested-with'] === 'XMLHttpRequest';

// 1. Catch-All 404 Handler (Unmatched Routes)
export const notFoundHandler = (req, res, next) => {
  if (wantsJson(req)) {
    return res.status(404).json({
      success: false,
      message: 'Page not found.'
    });
  }

  const isAdminRoute = req.originalUrl.startsWith('/admin');

  return res.status(404).render('404', {
    title: 'Page Not Found',
    message: `We couldn't find "${req.originalUrl}" on StrideX.`,
    backUrl: isAdminRoute ? '/admin/users' : '/',
    backLabel: isAdminRoute ? 'BACK TO ADMIN PORTAL →' : 'RETURN TO STRIDEX HOME →'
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
        ? 'Image file is too large. Please upload a smaller image.'
        : err.code === 'LIMIT_FILE_COUNT'
        ? 'Too many image files uploaded.'
        : err.message || 'Invalid image file uploaded.';

    if (wantsJson(req)) {
      return res.status(400).json({ success: false, message: uploadMsg });
    }

    if (req.session) {
      req.session.errorMessage = uploadMsg;
    }
    return res.status(400).redirect(isAdminRoute ? '/admin/products' : '/');
  }

  const statusCode = err.status || err.statusCode || 500;
  const message =
    process.env.NODE_ENV === 'production' && statusCode >= 500
      ? 'An unexpected server error occurred. Please try again later.'
      : err.message || 'Something went wrong!';

  if (wantsJson(req)) {
    return res.status(statusCode).json({
      success: false,
      message
    });
  }

  return res.status(statusCode).render('500', {
    statusCode,
    title: 'Something Went Wrong',
    message,
    backUrl: isAdminRoute ? '/admin/users' : '/',
    backLabel: isAdminRoute ? 'BACK TO ADMIN PORTAL →' : 'RETURN TO STRIDEX HOME →'
  });
};