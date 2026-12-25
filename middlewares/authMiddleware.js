import User from '../models/User.js';
import { AUTH_ERRORS, HTTP_STATUS } from '../utils/errorConstants.js';

// Customer Routes
export const isUserLoggedIn = async (req, res, next) => {
  try {
    if (!req.session.user) {
      return res.redirect('/login');
    }
    const currentUser = await User.findById(req.session.user.id);
    if (!currentUser || currentUser.isBlocked) {
      req.session.destroy();
      return res.redirect('/login');
    }
    next();
  } catch (error) {
    console.error('Auth Middleware Error:', error);
    res.redirect('/login');
  }
};

// 2. Protect Admin Routes
export const isAdminLoggedIn = (req, res, next) => {
  if (req.session.admin && req.session.admin.role === 'admin') {
    return next();
  }
  res.redirect('/admin/login');
};

export const AUTH_MIDDLEWARE_CONSTANTS = {
  UNAUTHORIZED_STATUS: HTTP_STATUS.UNAUTHORIZED,
  SIGN_IN_REQUIRED: AUTH_ERRORS.SIGN_IN_REQUIRED || 'Please sign in first.'
};