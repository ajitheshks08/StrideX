import express from 'express';
import * as userController from '../controllers/userController.js';
import * as profileController from '../controllers/profileController.js';
import { isUserLoggedIn } from '../middlewares/authMiddleware.js';
import upload from '../middlewares/uploadMiddleware.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';
import { getShopPage, getProductDetail } from '../controllers/userShopController.js';
import * as cartController from '../controllers/cartController.js';
import * as wishlistController from '../controllers/wishlistController.js';

const router = express.Router();

// Home
router.get(['/', '/home'], userController.getHome);

// Registration & OTP
router.get('/register', userController.getRegister);
router.post('/register', authLimiter, userController.postRegister);
router.get('/verify-otp', userController.getVerifyOtp);
router.post('/verify-otp', otpLimiter, userController.postVerifyOtp);
router.post('/resend-otp', otpLimiter, userController.resendOtp);

// Login & Logout
router.get('/login', userController.getLogin);
router.post('/login', authLimiter, userController.postLogin);
router.post('/logout', userController.logout);

// Forgot & Reset Password
router.get('/forgot-password', userController.getForgotPassword);
router.post('/forgot-password', otpLimiter, userController.postForgotPassword);
router.get('/reset-password', userController.getResetPassword);
router.post('/verify-reset-otp', otpLimiter, userController.postVerifyResetOtp);
router.post('/resend-reset-otp', otpLimiter, userController.resendResetOtp);
router.post('/reset-password', userController.postResetPassword);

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
router.delete('/addresses/:id', isUserLoggedIn, profileController.deleteAddress);
router.patch('/addresses/:id/default', isUserLoggedIn, profileController.setDefaultAddress);

// Storefront Catalog & Product Detail
router.get('/shop', getShopPage);
router.get('/product/:id', getProductDetail);

// Cart Routes (Dedicated cartController)
router.get('/cart', isUserLoggedIn, cartController.getCartPage);
router.post('/cart/add', cartController.postAddToCart);
router.patch('/cart/update/:itemId', isUserLoggedIn, cartController.patchCartItemQty);
router.delete('/cart/remove/:itemId', isUserLoggedIn, cartController.deleteCartItem);

// Wishlist Routes (Dedicated wishlistController)
router.get('/wishlist', isUserLoggedIn, wishlistController.getWishlistPage);
router.post(['/wishlist/add', '/wishlist/toggle'], wishlistController.postAddToWishlist);
router.delete('/wishlist/remove/:itemId', isUserLoggedIn, wishlistController.deleteWishlistItem);

export default router;