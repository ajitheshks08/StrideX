import bcrypt from 'bcrypt';
import User from '../models/User.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import sendEmail from '../utils/mailer.js';
import {
  isValidName,
  isValidEmail,
  isStrongPassword,
  isValidOtp
} from '../utils/validator.js';

// Generate random 6-digit OTP
const generateOTP = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

// Render Home Page with live published products
export const getHome = async (req, res) => {
  try {
    const [rawProducts, activeCategories] = await Promise.all([
      Product.find({ isDeleted: false, isListed: true }).sort({ createdAt: -1 }),
      Category.find({ isDeleted: false, isListed: true })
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
      latestProducts
    });
  } catch (error) {
    console.error('Get Home Error:', error);
    res.render('user/home', {
      user: req.session.user || null,
      featuredProducts: [],
      latestProducts: []
    });
  }
};

// Render Register Page
export const getRegister = (req, res) => {
  res.render('user/register', { error: null, oldInput: {} });
};

// Register Form
export const postRegister = async (req, res) => {
  try {
    const { name, email, password, confirmPassword } = req.body;

    if (!isValidName(name)) {
      return res.status(400).render('user/register', {
        error: 'Enter a valid name (2–50 letters only).',
        oldInput: req.body
      });
    }
    if (!isValidEmail(email)) {
      return res.status(400).render('user/register', {
        error: 'Please enter a valid email address.',
        oldInput: req.body
      });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).render('user/register', {
        error: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
        oldInput: req.body
      });
    }
    if (password !== confirmPassword) {
      return res.status(400).render('user/register', {
        error: 'Passwords do not match.',
        oldInput: req.body
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(409).render('user/register', {
        error: 'Email is already registered.',
        oldInput: req.body
      });
    }

    // Hash password & generate 6-digit OTP
    const hashedPassword = await bcrypt.hash(password, 10);
    const otp = generateOTP();
    const otpExpiry = Date.now() + 60 * 1000;

    // Store temporarily in session until OTP is verified
    req.session.tempUser = {
      name: cleanName,
      email: cleanEmail,
      password: hashedPassword,
      otp,
      otpExpiry
    };

    // Send OTP Email
    await sendEmail(
      cleanEmail,
      'StrideX - Verify Your Account OTP',
      `<h3>Welcome to StrideX, ${cleanName}!</h3>
       <p>Your verification OTP is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.redirect('/verify-otp');
  } catch (error) {
    console.error('Register OTP Error:', error);
    res.status(500).render('user/register', {
      error: 'Failed to send OTP. Check email settings.',
      oldInput: req.body
    });
  }
};

// Render Verify OTP Page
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

// Handle OTP Verification -> Save User to MongoDB
export const postVerifyOtp = async (req, res) => {
  try {
    const otp = req.body.otp?.trim();
    const tempUser = req.session.tempUser;

    if (!tempUser) {
      return res.redirect('/register');
    }

    if (Date.now() > tempUser.otpExpiry) {
      return res.status(400).render('user/verifyOtp', {
        email: tempUser.email,
        remainingSeconds: 0,
        error: 'OTP has expired. Please click Resend OTP.',
        message: null
      });
    }

    if (!isValidOtp(otp) || otp !== tempUser.otp) {
      const remainingSeconds = Math.max(0, Math.floor((tempUser.otpExpiry - Date.now()) / 1000));
      return res.status(400).render('user/verifyOtp', {
        email: tempUser.email,
        remainingSeconds,
        error: 'Invalid 6-digit OTP. Please try again.',
        message: null
      });
    }

    // Double-check email wasn't registered in the meantime
    const alreadyExists = await User.findOne({ email: tempUser.email });
    if (alreadyExists) {
      req.session.tempUser = null;
      req.session.errorMessage = 'Account already exists. Please log in.';
      return res.redirect('/login');
    }

    // OTP is valid! Save user permanently to MongoDB
    await User.create({
      name: tempUser.name,
      email: tempUser.email,
      password: tempUser.password
    });

    req.session.tempUser = null;
    req.session.successMessage = 'Account verified! Please sign in.';
    res.redirect('/login');
  } catch (error) {
    console.error('Verify OTP Error:', error);
    res.redirect('/register');
  }
};

// Resend Signup OTP
export const resendOtp = async (req, res) => {
  try {
    const tempUser = req.session.tempUser;
    if (!tempUser) {
      return res.redirect('/register');
    }

    const newOtp = generateOTP();
    tempUser.otp = newOtp;
    tempUser.otpExpiry = Date.now() + 60 * 1000;

    await sendEmail(
      tempUser.email,
      'StrideX - New Verification OTP',
      `<p>Your new StrideX verification OTP is: <strong>${newOtp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    req.session.successMessage = 'A new OTP has been sent to your email!';
    res.redirect('/verify-otp');
  } catch (error) {
    console.error('Resend OTP Error:', error);
    res.redirect('/verify-otp');
  }
};

// Render Login Page
export const getLogin = (req, res) => {
  res.render('user/login', {
    error: res.locals.errorMessage,
    message: res.locals.successMessage,
    oldInput: {}
  });
};

// Handle Login
export const postLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isValidEmail(email) || !password || typeof password !== 'string') {
      return res.status(400).render('user/login', {
        error: 'Please enter a valid email and password.',
        message: null,
        oldInput: req.body
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });

    if (!user || user.role !== 'user') {
      return res.status(401).render('user/login', {
        error: 'Invalid email or password.',
        message: null,
        oldInput: req.body
      });
    }
    if (user.isBlocked) {
      return res.status(403).render('user/login', {
        error: 'Your account has been blocked by the administrator.',
        message: null,
        oldInput: req.body
      });
    }
    if (!user.password) {
      return res.status(400).render('user/login', {
        error: 'This account uses Google Sign-In. Please click "Sign in with Google".',
        message: null,
        oldInput: req.body
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).render('user/login', {
        error: 'Invalid email or password.',
        message: null,
        oldInput: req.body
      });
    }

    req.session.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role
    };

    res.redirect('/');
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).render('user/login', {
      error: 'Login failed.',
      message: null,
      oldInput: req.body
    });
  }
};

// Render Forgot Password Page
export const getForgotPassword = (req, res) => {
  res.render('user/forgotPassword', { error: null, oldInput: {} });
};

// Handle Forgot Password -> Send 6-Digit OTP
export const postForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isValidEmail(email)) {
      return res.status(400).render('user/forgotPassword', {
        error: 'Please enter a valid email address.',
        oldInput: req.body
      });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase(), role: 'user' });

    if (!user) {
      return res.status(404).render('user/forgotPassword', {
        error: 'No customer account found with that email address.',
        oldInput: req.body
      });
    }

    const otp = generateOTP();
    req.session.resetSession = {
      email: user.email,
      otp,
      otpExpiry: Date.now() + 60 * 1000,
      isOtpVerified: false
    };

    await sendEmail(
      user.email,
      'StrideX - Password Reset OTP',
      `<h3>Password Reset Request</h3>
       <p>Your OTP to reset your StrideX password is: <strong>${otp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    res.redirect('/reset-password');
  } catch (error) {
    console.error('Forgot Password Error:', error);
    res.status(500).render('user/forgotPassword', {
      error: 'Failed to send OTP. Try again.',
      oldInput: req.body
    });
  }
};

// Render Same-Window OTP + New Password Page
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

// A. Verify Reset OTP
export const postVerifyResetOtp = (req, res) => {
  const otp = req.body.otp?.trim();
  const resetSession = req.session.resetSession;

  if (!resetSession) {
    return res.redirect('/forgot-password');
  }

  if (Date.now() > resetSession.otpExpiry) {
    return res.status(400).render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds: 0,
      error: 'OTP expired. Please click Resend OTP.',
      message: null
    });
  }

  if (!isValidOtp(otp) || otp !== resetSession.otp) {
    const remainingSeconds = Math.max(0, Math.floor((resetSession.otpExpiry - Date.now()) / 1000));
    return res.status(400).render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds,
      error: 'Invalid 6-digit OTP. Please try again.',
      message: null
    });
  }

  resetSession.isOtpVerified = true;

  res.render('user/resetPassword', {
    email: resetSession.email,
    isOtpVerified: true,
    remainingSeconds: 0,
    error: null,
    message: 'OTP Verified! Create your new password below.'
  });
};

// B. Resend Reset OTP
export const resendResetOtp = async (req, res) => {
  try {
    const resetSession = req.session.resetSession;
    if (!resetSession) {
      return res.redirect('/forgot-password');
    }

    const newOtp = generateOTP();
    resetSession.otp = newOtp;
    resetSession.otpExpiry = Date.now() + 60 * 1000;

    await sendEmail(
      resetSession.email,
      'StrideX - New Password Reset OTP',
      `<p>Your new password reset OTP is: <strong>${newOtp}</strong></p>
       <p>This code expires in 60 seconds.</p>`
    );

    req.session.successMessage = 'A new OTP has been sent to your email!';
    res.redirect('/reset-password');
  } catch (error) {
    console.error('Resend Reset OTP Error:', error);
    res.redirect('/reset-password');
  }
};

// C. Save New Password & Redirect to Login
export const postResetPassword = async (req, res) => {
  try {
    const resetSession = req.session.resetSession;
    const { password, confirmPassword } = req.body;

    if (!resetSession || !resetSession.isOtpVerified) {
      return res.redirect('/forgot-password');
    }

    if (!isStrongPassword(password)) {
      return res.status(400).render('user/resetPassword', {
        email: resetSession.email,
        isOtpVerified: true,
        remainingSeconds: 0,
        error: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
        message: null
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).render('user/resetPassword', {
        email: resetSession.email,
        isOtpVerified: true,
        remainingSeconds: 0,
        error: 'Passwords do not match.',
        message: null
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await User.updateOne(
      { email: resetSession.email },
      { $set: { password: hashedPassword } }
    );

    req.session.resetSession = null;
    req.session.successMessage = 'Password changed successfully! Please log in with your new password.';
    res.redirect('/login');
  } catch (error) {
    console.error('Save New Password Error:', error);
    res.redirect('/forgot-password');
  }
};

// Logout
export const logout = (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
};