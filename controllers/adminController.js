import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import User from '../models/User.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Coupon from '../models/Coupon.js';
import sendEmail from '../utils/mailer.js';
import {
  AUTH_ERRORS,
  AUTH_MESSAGES,
  COMMON_ERRORS,
  EMAIL_TEMPLATES,
  HTTP_STATUS
} from '../utils/errorConstants.js';
import { FREE_SHIPPING_THRESHOLD } from '../utils/pricing.js';
import { drawSalesReport, getOrdersCsv, getProductsCsv } from '../utils/reportFile.js';
import {
  REPORT_RANGES,
  buildSalesReport,
  getAllTimeSales,
  getLowStockItems,
  getReportRange,
  toDateInput
} from '../utils/salesReport.js';
import {
  isValidEmail,
  isStrongPassword,
  isValidOtp
} from '../utils/validator.js';

const OTP_TTL_MS = 60 * 1000;
const BCRYPT_SALT_ROUNDS = 10;
const DEFAULT_USERS_LIMIT = 6;
const MAX_SEARCH_LENGTH = 100;
const DASHBOARD_LIST_LIMIT = 8;
const RECENT_ORDERS_LIMIT = 6;

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Render Admin Login Page
export const getAdminLogin = (req, res) => {
  if (req.session.admin) {
    return res.redirect('/admin/dashboard');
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
      return res.status(HTTP_STATUS.BAD_REQUEST).render('admin/adminLogin', {
        error: AUTH_ERRORS.INVALID_ADMIN_EMAIL_PASSWORD,
        message: null,
        oldInput: req.body
      });
    }

    const admin = await User.findOne({ email: email.trim().toLowerCase(), role: 'admin' });
    if (!admin || !admin.password) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).render('admin/adminLogin', {
        error: AUTH_ERRORS.INVALID_ADMIN_CREDENTIALS,
        message: null,
        oldInput: req.body
      });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).render('admin/adminLogin', {
        error: AUTH_ERRORS.INVALID_ADMIN_CREDENTIALS,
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

    res.redirect('/admin/dashboard');
  } catch (error) {
    console.error('Admin Login Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).render('admin/adminLogin', {
      error: COMMON_ERRORS.SOMETHING_WENT_WRONG,
      message: null,
      oldInput: req.body
    });
  }
};

// Render Admin Dashboard
export const getDashboard = async (req, res) => {
  try {
    const reportRange = getReportRange(req.query);
    const [
      totalUsers,
      totalProducts,
      totalCoupons,
      totalOrders,
      totalRevenue,
      recentOrders,
      lowStockItems,
      report
    ] = await Promise.all([
      User.countDocuments({ role: { $ne: 'admin' } }),
      Product.countDocuments({ isDeleted: false }),
      Coupon.countDocuments({ isActive: true }),
      Order.countDocuments(),
      getAllTimeSales(),
      Order.find().sort({ createdAt: -1 }).limit(RECENT_ORDERS_LIMIT).lean(),
      getLowStockItems(),
      buildSalesReport(reportRange)
    ]);

    const message = req.session.successMessage || null;
    const error = reportRange.error || req.session.errorMessage || null;
    delete req.session.successMessage;
    delete req.session.errorMessage;

    return res.render('admin/dashboard', {
      admin: req.session.admin || { name: 'Admin', email: req.session.adminEmail || '' },
      stats: {
        totalUsers,
        totalProducts,
        totalCoupons,
        totalOrders,
        totalRevenue
      },
      recentOrders,
      report: {
        ...report,
        products: report.products.slice(0, DASHBOARD_LIST_LIMIT),
        categories: report.categories.slice(0, DASHBOARD_LIST_LIMIT)
      },
      reportRange: {
        range: reportRange.range,
        from: toDateInput(reportRange.from),
        to: toDateInput(reportRange.to)
      },
      rangeLabels: REPORT_RANGES,
      lowStockCount: lowStockItems.length,
      lowStockItems: lowStockItems.slice(0, DASHBOARD_LIST_LIMIT),
      message,
      error
    });
  } catch (error) {
    console.error('Admin Dashboard Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).send(`Dashboard error: ${error.message}`);
  }
};

// GET /admin/reports/sales?format=pdf|orders|products (Download the sales report)
export const downloadSalesReport = async (req, res) => {
  try {
    const reportRange = getReportRange(req.query);
    if (reportRange.error) {
      req.session.errorMessage = reportRange.error;
      return res.redirect('/admin/dashboard');
    }

    const report = await buildSalesReport(reportRange);
    const dates = `${toDateInput(reportRange.from)}-to-${toDateInput(reportRange.to)}`;

    if (req.query.format === 'orders' || req.query.format === 'products') {
      const csv = req.query.format === 'orders' ? getOrdersCsv(report) : getProductsCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="stridex-${req.query.format}-${dates}.csv"`
      );
      return res.send(csv);
    }

    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="stridex-sales-${dates}.pdf"`);
    doc.pipe(res);
    drawSalesReport(doc, report);
    return doc.end();
  } catch (error) {
    console.error('Download Sales Report Error:', error);
    if (res.headersSent) return res.destroy();
    req.session.errorMessage = COMMON_ERRORS.SERVER_ERROR;
    return res.redirect('/admin/dashboard');
  }
};

// Render Admin Settings
export const getSettings = (req, res) => {
  const admin = req.session.admin || { name: 'Admin', email: req.session.adminEmail || '' };
  const settings = req.app.locals.storeSettings || {
    storeName: 'STRIDEX',
    supportEmail: 'support@stridex.in',
    freeShippingMin: FREE_SHIPPING_THRESHOLD,
    referralCreditReward: 300,
    referralFriendDiscount: 200,
    maintenanceMode: false
  };

  const message = req.session.successMessage || null;
  const error = req.session.errorMessage || null;
  delete req.session.successMessage;
  delete req.session.errorMessage;

  res.render('admin/settings', {
    admin,
    settings,
    message,
    error
  });
};

// Save Admin Settings
export const postSettings = (req, res) => {
  const {
    storeName,
    supportEmail,
    freeShippingMin,
    referralCreditReward,
    referralFriendDiscount,
    maintenanceMode
  } = req.body;

  req.app.locals.storeSettings = {
    storeName: (storeName || 'STRIDEX').trim(),
    supportEmail: (supportEmail || 'support@stridex.in').trim(),
    freeShippingMin: Math.max(0, Number(freeShippingMin || FREE_SHIPPING_THRESHOLD)),
    referralCreditReward: Math.max(0, Number(referralCreditReward || 300)),
    referralFriendDiscount: Math.max(0, Number(referralFriendDiscount || 200)),
    maintenanceMode: maintenanceMode === 'on'
  };

  req.session.successMessage = 'Admin settings updated.';
  res.redirect('/admin/settings');
};

// Toggle Block / Unblock Customer (AJAX + Standard Fallback)
export const toggleBlockUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      if (req.headers.accept?.includes('application/json')) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: AUTH_ERRORS.INVALID_CUSTOMER_ID });
      }
      return res.redirect('/admin/users');
    }

    const user = await User.findOne({ _id: id, role: 'user' });
    if (!user) {
      if (req.headers.accept?.includes('application/json')) {
        return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: AUTH_ERRORS.CUSTOMER_NOT_FOUND_BY_ID });
      }
      return res.redirect('/admin/users');
    }

    user.isBlocked = !user.isBlocked;
    await user.save();

    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.status(HTTP_STATUS.OK).json({
        success: true,
        isBlocked: user.isBlocked,
        message: `${user.name} has been ${user.isBlocked ? 'blocked' : 'unblocked'}.`
      });
    }

    res.redirect('/admin/users');
  } catch (error) {
    console.error('Toggle Block Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: COMMON_ERRORS.SERVER_ERROR });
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
        error: AUTH_ERRORS.INVALID_EMAIL,
        message: null
      });
    }

    const admin = await User.findOne({ email: email.toLowerCase().trim(), role: 'admin' });

    if (!admin) {
      return res.render('admin/adminForgotPassword', {
        step: 'email',
        email: '',
        error: AUTH_ERRORS.ADMIN_NOT_FOUND,
        message: null
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    req.session.adminReset = {
      email: admin.email,
      otp,
      otpExpiry: Date.now() + OTP_TTL_MS
    };

    await sendEmail(
      admin.email,
      EMAIL_TEMPLATES.ADMIN_RECOVERY_OTP_SUBJECT,
      `<h3>Administrator Key Recovery</h3>
       <p>Your 6-digit recovery OTP is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.render('admin/adminForgotPassword', {
      step: 'verify',
      email: admin.email,
      error: null,
      message: AUTH_MESSAGES.ADMIN_OTP_SENT
    });
  } catch (error) {
    console.error('Admin Forgot Key Error:', error);
    res.render('admin/adminForgotPassword', {
      step: 'email',
      email: '',
      error: AUTH_ERRORS.ADMIN_OTP_SEND_FAILED,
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
        error: AUTH_ERRORS.INVALID_OR_EXPIRED_OTP,
        message: null
      });
    }

    if (!isStrongPassword(newPassword)) {
      return res.render('admin/adminForgotPassword', {
        step: 'verify',
        email: adminReset.email,
        error: AUTH_ERRORS.WEAK_ADMIN_KEY,
        message: null
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
    await User.updateOne({ email: adminReset.email, role: 'admin' }, { $set: { password: hashedPassword } });
    req.session.adminReset = null;

    res.render('admin/adminLogin', {
      error: null,
      message: AUTH_MESSAGES.ADMIN_KEY_UPDATED,
      oldInput: {}
    });
  } catch (error) {
    console.error('Admin Reset Key Error:', error);
    res.redirect('/admin/forgot-password');
  }
};

// Render Customer Listing with Search, Status Filter, Sort & Pagination
export const getUsersList = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim().slice(0, MAX_SEARCH_LENGTH) : '';
    const allowedStatus = ['all', 'active', 'inactive'];
    const allowedSort = ['newest', 'oldest', 'name'];

    const status = allowedStatus.includes(req.query.status) ? req.query.status : 'all';
    const sort = allowedSort.includes(req.query.sort) ? req.query.sort : 'newest';
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || DEFAULT_USERS_LIMIT);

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
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;

    const users = await User.find(query)
      .sort(sortOption)
      .skip(skip)
      .limit(limit);

    res.render('admin/usersList', {
      users,
      search,
      status,
      sort,
      currentPage,
      totalPages,
      totalUsers,
      skipCount: skip,
      adminEmail: req.session.admin?.email || req.session.adminEmail || 'admin@stridex.com'
    });
  } catch (error) {
    console.error('Get Users Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).send(COMMON_ERRORS.SERVER_ERROR);
  }
};