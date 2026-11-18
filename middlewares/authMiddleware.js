import User from '../models/User.js';

// 1. Protect Customer Routes (Also checks if Admin blocked them!)
export const isUserLoggedIn = async (req, res, next) => {
  try {
    // Check if user session exists
    if (!req.session.user) {
      return res.redirect('/login');
    }

    // Fetch fresh status from DB to see if Admin blocked them just now
    const currentUser = await User.findById(req.session.user.id);
    if (!currentUser || currentUser.isBlocked) {
      req.session.destroy(); // Kick them out immediately
      return res.redirect('/login');
    }

    next(); // Everything is good -> let them pass to the controller!
  } catch (error) {
    console.error('Auth Middleware Error:', error);
    res.redirect('/login');
  }
};

// 2. Protect Admin Routes
export const isAdminLoggedIn = (req, res, next) => {
  // Check if admin session exists AND role is strictly 'admin'
  if (req.session.admin && req.session.admin.role === 'admin') {
    return next();
  }
  res.redirect('/admin/login');
};