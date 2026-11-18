import bcrypt from 'bcrypt';
import User from '../models/User.js';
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

// Render Home Page
export const getHome = (req, res) => {
  res.render('user/home', { user: req.session.user || null });
};

// Render Register Page
export const getRegister = (req, res) => {
  res.render('user/register', { error: null });
};

// Handle Register Form -> Send OTP (Do NOT save to DB yet)
export const postRegister = async (req, res) => {
  try {
    const { name, email, password, confirmPassword } = req.body;

    if (!isValidName(name)) {
      return res.render('user/register', { error: 'Enter a valid name (2–50 letters only).' });
    }
    if (!isValidEmail(email)) {
      return res.render('user/register', { error: 'Please enter a valid email address.' });
    }
    if (!isStrongPassword(password)) {
      return res.render('user/register', {
        error: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.'
      });
    }
    if (password !== confirmPassword) {
      return res.render('user/register', { error: 'Passwords do not match.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.render('user/register', { error: 'Email is already registered.' });
    }

    // Hash password & generate 6-digit OTP
    const hashedPassword = await bcrypt.hash(password, 10);
    const otp = generateOTP();
    const otpExpiry = Date.now() + 60 * 1000; // Expires in 60 seconds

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
    res.render('user/register', { error: 'Failed to send OTP. Check email settings.' });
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
    message: null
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
      return res.render('user/verifyOtp', {
        email: tempUser.email,
        remainingSeconds: 0,
        error: 'OTP has expired. Please click Resend OTP.',
        message: null
      });
    }

    if (!isValidOtp(otp) || otp !== tempUser.otp) {
      const remainingSeconds = Math.max(0, Math.floor((tempUser.otpExpiry - Date.now()) / 1000));
      return res.render('user/verifyOtp', {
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
      return res.render('user/login', { error: 'Account already exists. Please log in.', message: null });
    }

    // OTP is valid! Save user permanently to MongoDB
    await User.create({
      name: tempUser.name,
      email: tempUser.email,
      password: tempUser.password
    });

    req.session.tempUser = null;
    res.render('user/login', { error: null, message: 'Account verified! Please sign in.' });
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

    res.render('user/verifyOtp', {
      email: tempUser.email,
      remainingSeconds: 60,
      error: null,
      message: 'A new OTP has been sent to your email!'
    });
  } catch (error) {
    console.error('Resend OTP Error:', error);
    res.redirect('/verify-otp');
  }
};

// Render Login Page
export const getLogin = (req, res) => {
  res.render('user/login', { error: null, message: null });
};

// Handle Login
export const postLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!isValidEmail(email) || !password || typeof password !== 'string') {
      return res.render('user/login', { error: 'Please enter a valid email and password.', message: null });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });

    if (!user || user.role !== 'user') {
      return res.render('user/login', { error: 'Invalid email or password.', message: null });
    }
    if (user.isBlocked) {
      return res.render('user/login', {
        error: 'Your account has been blocked by the administrator.',
        message: null
      });
    }
    if (!user.password) {
      return res.render('user/login', {
        error: 'This account uses Google Sign-In. Please click "Sign in with Google".',
        message: null
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.render('user/login', { error: 'Invalid email or password.', message: null });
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
    res.render('user/login', { error: 'Login failed.', message: null });
  }
};

// Render Forgot Password Page
export const getForgotPassword = (req, res) => {
  res.render('user/forgotPassword', { error: null });
};

// Handle Forgot Password -> Send 6-Digit OTP
export const postForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isValidEmail(email)) {
      return res.render('user/forgotPassword', { error: 'Please enter a valid email address.' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase(), role: 'user' });

    if (!user) {
      return res.render('user/forgotPassword', {
        error: 'No customer account found with that email address.'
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
    res.render('user/forgotPassword', { error: 'Failed to send OTP. Try again.' });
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
    message: null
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
    return res.render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds: 0,
      error: 'OTP expired. Please click Resend OTP.',
      message: null
    });
  }

  if (!isValidOtp(otp) || otp !== resetSession.otp) {
    const remainingSeconds = Math.max(0, Math.floor((resetSession.otpExpiry - Date.now()) / 1000));
    return res.render('user/resetPassword', {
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

    res.render('user/resetPassword', {
      email: resetSession.email,
      isOtpVerified: false,
      remainingSeconds: 60,
      error: null,
      message: 'A new OTP has been sent to your email!'
    });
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
      return res.render('user/resetPassword', {
        email: resetSession.email,
        isOtpVerified: true,
        remainingSeconds: 0,
        error: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
        message: null
      });
    }

    if (password !== confirmPassword) {
      return res.render('user/resetPassword', {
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

    res.render('user/login', {
      error: null,
      message: 'Password changed successfully! Please log in with your new password.'
    });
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