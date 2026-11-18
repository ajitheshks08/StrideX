import express from 'express';
import * as adminController from '../controllers/adminController.js';
import { isAdminLoggedIn } from '../middlewares/authMiddleware.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';

const router = express.Router();

// Public Admin Routes (No login needed yet)
router.get('/login', adminController.getAdminLogin);
router.post('/login', authLimiter, adminController.postAdminLogin);
router.get('/forgot-password', adminController.getAdminForgotPassword);
router.post('/forgot-password', otpLimiter, adminController.postAdminForgotPassword);
router.post('/reset-password', adminController.postAdminResetPassword);

// Protected Admin Routes (isAdminLoggedIn runs BEFORE the controller!)
router.get('/users', isAdminLoggedIn, adminController.getUsersList);
router.post('/users/:id/toggle-block', isAdminLoggedIn, adminController.toggleBlockUser);
router.get('/logout', isAdminLoggedIn, adminController.adminLogout);



export default router;