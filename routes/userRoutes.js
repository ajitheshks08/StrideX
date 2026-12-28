import express from 'express';
import * as userController from '../controllers/userController.js';
import * as profileController from '../controllers/profileController.js';
import * as referralController from '../controllers/referralController.js';
import { isUserLoggedIn } from '../middlewares/authMiddleware.js';
import upload from '../middlewares/uploadMiddleware.js';
import { verifyUploadedImages } from '../utils/imageFile.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';
import { getShopPage, getStoreMenu, getProductDetail } from '../controllers/userShopController.js';
import { postReview } from '../controllers/reviewController.js';
import * as cartController from '../controllers/cartController.js';
import * as wishlistController from '../controllers/wishlistController.js';
import * as orderController from '../controllers/orderController.js';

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

// Profile & Email Verification (Protected by isUserLoggedIn)
router.get('/profile', isUserLoggedIn, profileController.getProfile);
router.get('/profile/edit', isUserLoggedIn, profileController.getEditProfile);
router.post('/profile/edit', isUserLoggedIn, upload.single('profileImage'), verifyUploadedImages, profileController.postEditProfile);
router.get('/profile/verify-email', isUserLoggedIn, profileController.getVerifyEmailChange);
router.post('/profile/verify-email', isUserLoggedIn, profileController.postVerifyEmailChange);
router.post('/profile/change-password', isUserLoggedIn, profileController.postChangePassword);
router.post('/profile/referral/apply', isUserLoggedIn, referralController.postApplyReferralCode);

// Address Management (Protected by isUserLoggedIn)
router.post('/addresses/add', isUserLoggedIn, profileController.postAddAddress);
router.post('/addresses/edit/:id', isUserLoggedIn, profileController.postEditAddress);
router.delete('/addresses/:id', isUserLoggedIn, profileController.deleteAddress);
router.patch('/addresses/:id/default', isUserLoggedIn, profileController.setDefaultAddress);

// Storefront Catalog & Product Detail
router.get('/shop', getShopPage);
router.get('/shop/menu', getStoreMenu);
router.get('/product/:id', getProductDetail);
router.post('/product/:id/reviews', isUserLoggedIn, postReview);

// Cart Routes
router.get('/cart', isUserLoggedIn, cartController.getCartPage);
router.post('/cart/add', cartController.postAddToCart);
router.patch('/cart/update/:itemId', isUserLoggedIn, cartController.patchCartItemQty);
router.delete('/cart/remove/:itemId', isUserLoggedIn, cartController.deleteCartItem);

// Wishlist Routes
router.get('/wishlist', isUserLoggedIn, wishlistController.getWishlistPage);
router.post(['/wishlist/add', '/wishlist/toggle'], wishlistController.postAddToWishlist);
router.delete('/wishlist/remove/:itemId', isUserLoggedIn, wishlistController.deleteWishlistItem);

// Checkout & Razorpay (Test Mode)
router.get('/checkout', isUserLoggedIn, orderController.getCheckoutPage);
router.post('/checkout/check-address', isUserLoggedIn, orderController.checkCheckoutAddress);
router.post('/checkout/apply-coupon', isUserLoggedIn, orderController.applyCheckoutCoupon);
router.post('/checkout/place-order', isUserLoggedIn, orderController.placeOrder);
router.post('/checkout/razorpay/verify', isUserLoggedIn, orderController.verifyRazorpayPayment);
router.post('/checkout/razorpay/failed', isUserLoggedIn, orderController.markRazorpayPaymentFailed);
router.get('/checkout/success/:orderId', isUserLoggedIn, orderController.getOrderSuccessPage);
router.get('/checkout/failed/:orderId', isUserLoggedIn, orderController.getOrderFailedPage);

// User Order Management
router.get('/orders', isUserLoggedIn, orderController.getUserOrders);
router.get('/orders/:orderId', isUserLoggedIn, orderController.getUserOrderDetail);
router.post('/orders/:orderId/retry-razorpay', isUserLoggedIn, orderController.retryRazorpayPayment);
router.post('/orders/:orderId/cancel', isUserLoggedIn, orderController.cancelUserOrder);
router.post('/orders/:orderId/return', isUserLoggedIn, orderController.requestOrderReturn);
router.get('/orders/:orderId/invoice', isUserLoggedIn, orderController.downloadOrderInvoice);

export default router;