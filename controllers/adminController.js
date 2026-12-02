import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import User from '../models/User.js';
import sendEmail from '../utils/mailer.js';
import {
  isValidEmail,
  isStrongPassword,
  isValidOtp
} from '../utils/validator.js';
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');


// Render Admin Login Page
export const getAdminLogin = (req, res) => {
  if (req.session.admin) {
    return res.redirect('/admin/users');
  }
  res.render('admin/adminLogin', {
    error: res.locals.errorMessage,
    message: res.locals.successMessage,
    oldInput: {}
  });
};

// Handle Admin Login Form
export const postAdminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isValidEmail(email) || !password || typeof password !== 'string') {
      return res.status(400).render('admin/adminLogin', {
        error: 'Please enter a valid admin email and password.',
        message: null,
        oldInput: req.body
      });
    }

    const admin = await User.findOne({ email: email.trim().toLowerCase(), role: 'admin' });
    if (!admin || !admin.password) {
      return res.status(401).render('admin/adminLogin', {
        error: 'Invalid admin credentials.',
        message: null,
        oldInput: req.body
      });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(401).render('admin/adminLogin', {
        error: 'Invalid admin credentials.',
        message: null,
        oldInput: req.body
      });
    }

    req.session.admin = {
      id: admin._id.toString(),
      name: admin.name,
      email: admin.email,
      role: admin.role
    };
    req.session.adminEmail = admin.email;

    res.redirect('/admin/users');
  } catch (error) {
    console.error('Admin Login Error:', error);
    res.status(500).render('admin/adminLogin', {
      error: 'Something went wrong.',
      message: null,
      oldInput: req.body
    });
  }
};

// Toggle Block / Unblock Customer (AJAX + Standard Fallback)
export const toggleBlockUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      if (req.headers.accept?.includes('application/json')) {
        return res.status(400).json({ success: false, message: 'Invalid customer ID.' });
      }
      return res.redirect('/admin/users');
    }

    const user = await User.findOne({ _id: id, role: 'user' });
    if (!user) {
      if (req.headers.accept?.includes('application/json')) {
        return res.status(404).json({ success: false, message: 'Customer not found.' });
      }
      return res.redirect('/admin/users');
    }

    user.isBlocked = !user.isBlocked;
    await user.save();

    // Return JSON if called via AJAX (fetch)
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({
        success: true,
        isBlocked: user.isBlocked,
        message: `${user.name} has been ${user.isBlocked ? 'blocked' : 'unblocked'}.`
      });
    }

    res.redirect('/admin/users');
  } catch (error) {
    console.error('Toggle Block Error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Admin Logout
export const adminLogout = (req, res) => {
  req.session.admin = null;
  req.session.adminEmail = null;
  res.redirect('/admin/login');
};

// Render Admin Forgot Key Page
export const getAdminForgotPassword = (req, res) => {
  res.render('admin/adminForgotPassword', { step: 'email', email: '', error: null, message: null });
};

// Send OTP to Admin Email
export const postAdminForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isValidEmail(email)) {
      return res.render('admin/adminForgotPassword', {
        step: 'email',
        email: '',
        error: 'Please enter a valid email address.',
        message: null
      });
    }

    const admin = await User.findOne({ email: email.toLowerCase().trim(), role: 'admin' });

    if (!admin) {
      return res.render('admin/adminForgotPassword', {
        step: 'email',
        email: '',
        error: 'No administrator account found with that email.',
        message: null
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    req.session.adminReset = {
      email: admin.email,
      otp,
      otpExpiry: Date.now() + 60 * 1000
    };

    await sendEmail(
      admin.email,
      'StrideX Admin - Key Recovery OTP',
      `<h3>Administrator Key Recovery</h3>
       <p>Your 6-digit recovery OTP is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.render('admin/adminForgotPassword', {
      step: 'verify',
      email: admin.email,
      error: null,
      message: 'OTP sent to your administrator email!'
    });
  } catch (error) {
    console.error('Admin Forgot Key Error:', error);
    res.render('admin/adminForgotPassword', {
      step: 'email',
      email: '',
      error: 'Failed to send recovery email.',
      message: null
    });
  }
};

// Verify Admin OTP & Save New Key
export const postAdminResetPassword = async (req, res) => {
  try {
    const otp = req.body.otp?.trim();
    const { newPassword } = req.body;
    const adminReset = req.session.adminReset;

    if (!adminReset) return res.redirect('/admin/forgot-password');

    if (Date.now() > adminReset.otpExpiry || !isValidOtp(otp) || otp !== adminReset.otp) {
      return res.render('admin/adminForgotPassword', {
        step: 'verify',
        email: adminReset.email,
        error: 'Invalid or expired 6-digit OTP.',
        message: null
      });
    }

    if (!isStrongPassword(newPassword)) {
      return res.render('admin/adminForgotPassword', {
        step: 'verify',
        email: adminReset.email,
        error: 'New key must be at least 8 characters with uppercase, lowercase, number, and special character.',
        message: null
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await User.updateOne({ email: adminReset.email, role: 'admin' }, { $set: { password: hashedPassword } });
    req.session.adminReset = null;

    res.render('admin/adminLogin', {
      error: null,
      message: 'Admin key updated! Please sign in.'
    });
  } catch (error) {
    console.error('Admin Reset Key Error:', error);
    res.redirect('/admin/forgot-password');
  }
};

// Render Customer Listing with Search, Status Filter, Sort & Pagination
export const getUsersList = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim().slice(0, 100) : '';
    const allowedStatus = ['all', 'active', 'inactive'];
    const allowedSort = ['newest', 'oldest', 'name'];

    const status = allowedStatus.includes(req.query.status) ? req.query.status : 'all';
    const sort = allowedSort.includes(req.query.sort) ? req.query.sort : 'newest';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 6;
    const skip = (page - 1) * limit;

    // Build Query: Exclude admin accounts
    const query = { role: 'user' };

    if (search) {
      const safeSearch = escapeRegex(search);
      query.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { phone: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    if (status === 'active') query.isBlocked = false;
    if (status === 'inactive') query.isBlocked = true;

    let sortOption = { createdAt: -1 };
    if (sort === 'oldest') sortOption = { createdAt: 1 };
    if (sort === 'name') sortOption = { name: 1 };

    const totalUsers = await User.countDocuments(query);
    const totalPages = Math.max(1, Math.ceil(totalUsers / limit));

    const users = await User.find(query)
      .sort(sortOption)
      .skip(skip)
      .limit(limit);

    res.render('admin/usersList', {
      users,
      search,
      status,
      sort,
      currentPage: page,
      totalPages,
      totalUsers,
      skipCount: skip,
      adminEmail: req.session.admin?.email || req.session.adminEmail || 'admin@stridex.com'
    });
  } catch (error) {
    console.error('Get Users Error:', error);
    res.status(500).send('Server Error');
  }
};