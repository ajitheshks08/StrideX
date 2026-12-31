import bcrypt from 'bcrypt';
import User from '../models/User.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import sendEmail from '../utils/mailer.js';
import { getStoreRating } from '../utils/reviewHelper.js';
import { attachReferralOnSignup, ensureUserReferralCode } from './referralController.js';
import {
  AUTH_ERRORS,
  AUTH_MESSAGES,
  EMAIL_TEMPLATES,
  HTTP_STATUS
} from '../utils/errorConstants.js';
import {
  isValidName,
  isValidEmail,
  isStrongPassword,
  isValidOtp
} from '../utils/validator.js';

const OTP_TTL_MS = 60 * 1000;
const BCRYPT_SALT_ROUNDS = 10;

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

export const getHome = async (req, res) => {
  const emailjsConfig = {
    publicKey: process.env.EMAILJS_PUBLIC_KEY || '',
    serviceId: process.env.EMAILJS_SERVICE_ID || '',
    templateId: process.env.EMAILJS_TEMPLATE_ID || ''
  };

  try {
    const [rawProducts, activeCategories, storeRating] = await Promise.all([
      Product.find({ isDeleted: false, isListed: true }).sort({ createdAt: -1 }),
      Category.find({ isDeleted: false, isListed: true }),
      getStoreRating()
    ]);

    const activeCatSet = new Set(
      activeCategories.map(
        (c) => `${(c.department || '').trim().toLowerCase()}|${(c.category || '').trim().toLowerCase()}`
      )
    );

    const storefrontProducts = [];
    const featuredCards = [];

    rawProducts.forEach((doc) => {
      const p = doc.toObject();
      const liveVariants = (p.variants || []).filter(
        (v) => !v.isDeleted && !v.isDraft && v.isListed && Array.isArray(v.images) && v.images.length > 0
      );
      if (liveVariants.length === 0) return;

      const key = `${(p.department || '').trim().toLowerCase()}|${(p.category || '').trim().toLowerCase()}`;
      if (activeCatSet.size > 0 && !activeCatSet.has(key)) return;

      const primary = liveVariants.find((v) => v.isFeatured) || liveVariants[0];
      const thumb = primary.images.find((im) => im.isThumbnail) || primary.images[0];
      const regPrice = primary.regularPrice || p.regularPrice;
      const salePrice = primary.salePrice || p.salePrice || regPrice;

      storefrontProducts.push({
        ...p,
        thumbnailUrl: thumb?.url || '/images/default-category.png',
        displayRegularPrice: regPrice,
        displaySalePrice: salePrice,
        discountPercent: regPrice > salePrice ? Math.round(((regPrice - salePrice) / regPrice) * 100) : 0
      });

      liveVariants
        .filter((v) => v.isFeatured)
        .forEach((fv) => {
          const fThumb = fv.images.find((im) => im.isThumbnail) || fv.images[0];
          const fReg = fv.regularPrice || p.regularPrice;
          const fSale = fv.salePrice || p.salePrice || fReg;

          featuredCards.push({
            ...p,
            name: `${p.name} (${fv.colorName})`,
            selectedVariantId: fv._id,
            thumbnailUrl: fThumb?.url || '/images/default-category.png',
            displayRegularPrice: fReg,
            displaySalePrice: fSale,
            discountPercent: fReg > fSale ? Math.round(((fReg - fSale) / fReg) * 100) : 0
          });
        });
    });

    const latestProducts = storefrontProducts.slice(0, 8);
    const featuredProducts = featuredCards.length > 0 ? featuredCards.slice(0, 8) : latestProducts.slice(0, 4);

    res.render('user/home', {
      user: req.session.user || null,
      featuredProducts,
      latestProducts,
      storeRating,
      emailjsConfig
    });
  } catch (error) {
    console.error('Get Home Error:', error);
    res.render('user/home', {
      user: req.session.user || null,
      featuredProducts: [],
      latestProducts: [],
      storeRating: { average: 0, count: 0 },
      emailjsConfig
    });
  }
};

export const getRegister = (req, res) => {
  res.render('user/register', { error: null, oldInput: {} });
};

export const postRegister = async (req, res) => {
  try {
    const { name, email, password, confirmPassword, referralCode } = req.body;

    if (!isValidName(name)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/register', {
        error: AUTH_ERRORS.INVALID_NAME,
        oldInput: req.body
      });
    }
    if (!isValidEmail(email)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/register', {
        error: AUTH_ERRORS.INVALID_EMAIL,
        oldInput: req.body
      });
    }
    if (!isStrongPassword(password)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/register', {
        error: AUTH_ERRORS.WEAK_PASSWORD,
        oldInput: req.body
      });
    }
    if (password !== confirmPassword) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/register', {
        error: AUTH_ERRORS.PASSWORD_MISMATCH,
        oldInput: req.body
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    const cleanReferralCode = String(referralCode || '').trim().toUpperCase();

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(HTTP_STATUS.CONFLICT).render('user/register', {
        error: AUTH_ERRORS.EMAIL_ALREADY_REGISTERED,
        oldInput: req.body
      });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    const otp = generateOTP();
    const otpExpiry = Date.now() + OTP_TTL_MS;

    req.session.tempUser = {
      name: cleanName,
      email: cleanEmail,
      password: hashedPassword,
      referralCode: cleanReferralCode,
      otp,
      otpExpiry
    };

    await sendEmail(
      cleanEmail,
      EMAIL_TEMPLATES.SIGNUP_OTP_SUBJECT,
      `<h3>Welcome to StrideX, ${cleanName}!</h3>
       <p>Your verification OTP is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.redirect('/verify-otp');
  } catch (error) {
    console.error('Register OTP Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).render('user/register', {
      error: AUTH_ERRORS.OTP_SEND_FAILED,
      oldInput: req.body
    });
  }
};

export const getVerifyOtp = (req, res) => {
  if (!req.session.tempUser) {
    return res.redirect('/register');
  }
  const remainingSeconds = Math.max(
    0,
    Math.floor((req.session.tempUser.otpExpiry - Date.now()) / 1000)
  );
  res.render('user/verifyOtp', {
    email: req.session.tempUser.email,
    remainingSeconds,
    error: null,
    message: res.locals.successMessage
  });
};

export const postVerifyOtp = async (req, res) => {
  try {
    const otp = req.body.otp?.trim();
    const tempUser = req.session.tempUser;

    if (!tempUser) {
      return res.redirect('/register');
    }

    if (Date.now() > tempUser.otpExpiry) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/verifyOtp', {
        email: tempUser.email,
        remainingSeconds: 0,
        error: AUTH_ERRORS.OTP_EXPIRED,
        message: null
      });
    }

    if (!isValidOtp(otp) || otp !== tempUser.otp) {
      const remainingSeconds = Math.max(0, Math.floor((tempUser.otpExpiry - Date.now()) / 1000));
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/verifyOtp', {
        email: tempUser.email,
        remainingSeconds,
        error: AUTH_ERRORS.INVALID_OTP,
        message: null
      });
    }

    const alreadyExists = await User.findOne({ email: tempUser.email });
    if (alreadyExists) {
      req.session.tempUser = null;
      req.session.errorMessage = AUTH_ERRORS.ACCOUNT_ALREADY_EXISTS;
      return res.redirect('/login');
    }

    const newUser = await User.create({
      name: tempUser.name,
      email: tempUser.email,
      password: tempUser.password
    });

    await ensureUserReferralCode(newUser);
    const referralResult = await attachReferralOnSignup({
      refereeId: newUser._id,
      referralCode: tempUser.referralCode
    });

    req.session.tempUser = null;
    req.session.successMessage = referralResult?.coupon
      ? `${AUTH_MESSAGES.ACCOUNT_VERIFIED} Referral coupon ${referralResult.coupon.code} (₹200 off) unlocked.`
      : AUTH_MESSAGES.ACCOUNT_VERIFIED;
    res.redirect('/login');
  } catch (error) {
    console.error('Verify OTP Error:', error);
    res.redirect('/register');
  }
};

export const resendOtp = async (req, res) => {
  try {
    const tempUser = req.session.tempUser;
    if (!tempUser) {
      return res.redirect('/register');
    }

    const newOtp = generateOTP();
    tempUser.otp = newOtp;
    tempUser.otpExpiry = Date.now() + OTP_TTL_MS;

    await sendEmail(
      tempUser.email,
      EMAIL_TEMPLATES.RESEND_SIGNUP_OTP_SUBJECT,
      `<p>Your new StrideX verification OTP is: <strong>${newOtp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    req.session.successMessage = AUTH_MESSAGES.OTP_RESENT;
    res.redirect('/verify-otp');
  } catch (error) {
    console.error('Resend OTP Error:', error);
    res.redirect('/verify-otp');
  }
};

export const getLogin = (req, res) => {
  res.render('user/login', {
    error: res.locals.errorMessage,
    message: res.locals.successMessage,
    oldInput: {}
  });
};

export const postLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isValidEmail(email) || !password || typeof password !== 'string') {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/login', {
        error: AUTH_ERRORS.INVALID_EMAIL_PASSWORD,
        message: null,
        oldInput: req.body
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });

    if (!user || user.role !== 'user') {
      return res.status(HTTP_STATUS.UNAUTHORIZED).render('user/login', {
        error: AUTH_ERRORS.INVALID_CREDENTIALS,
        message: null,
        oldInput: req.body
      });
    }
    if (user.isBlocked) {
      return res.status(HTTP_STATUS.FORBIDDEN).render('user/login', {
        error: AUTH_ERRORS.ACCOUNT_BLOCKED,
        message: null,
        oldInput: req.body
      });
    }
    if (!user.password) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/login', {
        error: AUTH_ERRORS.GOOGLE_ONLY_ACCOUNT,
        message: null,
        oldInput: req.body
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).render('user/login', {
        error: AUTH_ERRORS.INVALID_CREDENTIALS,
        message: null,
        oldInput: req.body
      });
    }

    req.session.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      storeCredit: Number(user.storeCredit || 0)
    };

    res.redirect('/');
  } catch (error) {
    console.error('Login Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).render('user/login', {
      error: AUTH_ERRORS.LOGIN_FAILED,
      message: null,
      oldInput: req.body
    });
  }
};

export const getForgotPassword = (req, res) => {
  res.render('user/forgotPassword', { error: null, oldInput: {} });
};

export const postForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isValidEmail(email)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/forgotPassword', {
        error: AUTH_ERRORS.INVALID_EMAIL,
        oldInput: req.body
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase(), role: 'user' });

    if (!user) {
      return res.status(HTTP_STATUS.NOT_FOUND).render('user/forgotPassword', {
        error: AUTH_ERRORS.CUSTOMER_NOT_FOUND,
        oldInput: req.body
      });
    }

    const otp = generateOTP();
    req.session.resetSession = {
      email: user.email,
      otp,
      otpExpiry: Date.now() + OTP_TTL_MS,
      isOtpVerified: false
    };

    await sendEmail(
      user.email,
      EMAIL_TEMPLATES.RESET_OTP_SUBJECT,
      `<h3>Password Reset Request</h3>
       <p>Your OTP to reset your StrideX password is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.redirect('/reset-password');
  } catch (error) {
    console.error('Forgot Password Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).render('user/forgotPassword', {
      error: AUTH_ERRORS.OTP_SEND_RETRY,
      oldInput: req.body
    });
  }
};

export const getResetPassword = (req, res) => {
  const resetSession = req.session.resetSession;
  if (!resetSession) {
    return res.redirect('/forgot-password');
  }

  const remainingSeconds = Math.max(
    0,
    Math.floor((resetSession.otpExpiry - Date.now()) / 1000)
  );

  res.render('user/resetPassword', {
    email: resetSession.email,
    isOtpVerified: resetSession.isOtpVerified,
    remainingSeconds,
    error: null,
    message: res.locals.successMessage
  });
};

export const postVerifyResetOtp = (req, res) => {
  const otp = req.body.otp?.trim();
  const resetSession = req.session.resetSession;

  if (!resetSession) {
    return res.redirect('/forgot-password');
  }

  if (Date.now() > resetSession.otpExpiry) {
    return res.status(HTTP_STATUS.BAD_REQUEST).render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds: 0,
      error: AUTH_ERRORS.RESET_OTP_EXPIRED,
      message: null
    });
  }

  if (!isValidOtp(otp) || otp !== resetSession.otp) {
    const remainingSeconds = Math.max(0, Math.floor((resetSession.otpExpiry - Date.now()) / 1000));
    return res.status(HTTP_STATUS.BAD_REQUEST).render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds,
      error: AUTH_ERRORS.INVALID_OTP,
      message: null
    });
  }

  resetSession.isOtpVerified = true;

  res.render('user/resetPassword', {
    email: resetSession.email,
    isOtpVerified: true,
    remainingSeconds: 0,
    error: null,
    message: AUTH_MESSAGES.RESET_OTP_VERIFIED
  });
};

export const resendResetOtp = async (req, res) => {
  try {
    const resetSession = req.session.resetSession;
    if (!resetSession) {
      return res.redirect('/forgot-password');
    }

    const newOtp = generateOTP();
    resetSession.otp = newOtp;
    resetSession.otpExpiry = Date.now() + OTP_TTL_MS;

    await sendEmail(
      resetSession.email,
      EMAIL_TEMPLATES.RESEND_RESET_OTP_SUBJECT,
      `<p>Your new password reset OTP is: <strong>${newOtp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    req.session.successMessage = AUTH_MESSAGES.OTP_RESENT;
    res.redirect('/reset-password');
  } catch (error) {
    console.error('Resend Reset OTP Error:', error);
    res.redirect('/reset-password');
  }
};

export const postResetPassword = async (req, res) => {
  try {
    const resetSession = req.session.resetSession;
    const { password, confirmPassword } = req.body;

    if (!resetSession || !resetSession.isOtpVerified) {
      return res.redirect('/forgot-password');
    }

    if (!isStrongPassword(password)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/resetPassword', {
        email: resetSession.email,
        isOtpVerified: true,
        remainingSeconds: 0,
        error: AUTH_ERRORS.WEAK_PASSWORD,
        message: null
      });
    }

    if (password !== confirmPassword) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/resetPassword', {
        email: resetSession.email,
        isOtpVerified: true,
        remainingSeconds: 0,
        error: AUTH_ERRORS.PASSWORD_MISMATCH,
        message: null
      });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    await User.updateOne(
      { email: resetSession.email },
      { $set: { password: hashedPassword } }
    );

    req.session.resetSession = null;
    req.session.successMessage = AUTH_MESSAGES.PASSWORD_CHANGED;
    res.redirect('/login');
  } catch (error) {
    console.error('Save New Password Error:', error);
    res.redirect('/forgot-password');
  }
};

export const logout = (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
};