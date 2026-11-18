import express from 'express';
import * as userController from '../controllers/userController.js';
import * as profileController from '../controllers/profileController.js';
import { isUserLoggedIn } from '../middlewares/authMiddleware.js';
import upload from '../middlewares/uploadMiddleware.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';

const router = express.Router();

// Home
router.get('/', userController.getHome);

// Registration & OTP
router.get('/register', userController.getRegister);
router.post('/register', authLimiter, userController.postRegister);
router.get('/verify-otp', userController.getVerifyOtp);
router.post('/verify-otp', otpLimiter, userController.postVerifyOtp);
router.post('/resend-otp', otpLimiter, userController.resendOtp);;

// Login & Logout
router.get('/login', userController.getLogin);
router.post('/login', authLimiter, userController.postLogin);
router.get('/logout', userController.logout);

// Forgot & Reset Password
// Forgot & Reset Password (OTP + New Password on same window)
router.get('/forgot-password', userController.getForgotPassword);
router.post('/forgot-password', otpLimiter, userController.postForgotPassword);
router.get('/reset-password', userController.getResetPassword);
router.post('/verify-reset-otp', otpLimiter, userController.postVerifyResetOtp);
router.post('/resend-reset-otp', otpLimiter, userController.resendResetOtp);
router.post('/reset-password', userController.postResetPassword);

// Add before module.exports = router:
// Profile & Email Verification (Protected by isUserLoggedIn!)
router.get('/profile', isUserLoggedIn, profileController.getProfile);
router.get('/profile/edit', isUserLoggedIn, profileController.getEditProfile);
router.post('/profile/edit', isUserLoggedIn, upload.single('profileImage'), profileController.postEditProfile);
router.get('/profile/verify-email', isUserLoggedIn, profileController.getVerifyEmailChange);
router.post('/profile/verify-email', isUserLoggedIn, profileController.postVerifyEmailChange);
router.post('/profile/change-password', isUserLoggedIn, profileController.postChangePassword);

// Address Management (Protected by isUserLoggedIn!)
router.post('/addresses/add', isUserLoggedIn, profileController.postAddAddress);
router.post('/addresses/edit/:id', isUserLoggedIn, profileController.postEditAddress);
router.post('/addresses/delete/:id', isUserLoggedIn, profileController.postDeleteAddress);
router.post('/addresses/default/:id', isUserLoggedIn, profileController.postSetDefaultAddress);

 

export default router;