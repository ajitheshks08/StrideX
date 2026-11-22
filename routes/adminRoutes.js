import express from 'express';
import * as adminController from '../controllers/adminController.js';
import { isAdminLoggedIn } from '../middlewares/authMiddleware.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';
import upload from '../middlewares/upload.js';
import {
  getCategories,
  postAddCategory,
  postEditCategory,
  toggleCategoryStatus,
  softDeleteCategory
} from '../controllers/categoryController.js';

const router = express.Router();

// Admin Root Path (/admin)
router.get('/', (req, res) => {
  if (req.session.admin && req.session.admin.role === 'admin') {
    return res.redirect('/admin/users');
  }
  res.redirect('/admin/login');
});

// Public Admin Routes (No login needed yet)
router.get('/login', adminController.getAdminLogin);
router.post('/login', authLimiter, adminController.postAdminLogin);
router.get('/forgot-password', adminController.getAdminForgotPassword);
router.post('/forgot-password', otpLimiter, adminController.postAdminForgotPassword);
router.post('/reset-password', adminController.postAdminResetPassword);

// Protected Admin Routes
router.get('/users', isAdminLoggedIn, adminController.getUsersList);
router.patch('/users/:id/toggle-block', isAdminLoggedIn, adminController.toggleBlockUser);
router.post('/logout', isAdminLoggedIn, adminController.adminLogout);

// Category Management
router.get('/categories', isAdminLoggedIn, getCategories);
router.post('/categories/add', isAdminLoggedIn, upload.single('bannerImage'), postAddCategory);
router.post('/categories/edit/:id', isAdminLoggedIn, upload.single('bannerImage'), postEditCategory);
router.patch('/categories/:id/toggle-status', isAdminLoggedIn, toggleCategoryStatus);
router.delete('/categories/:id', isAdminLoggedIn, softDeleteCategory);


import {
  getAddProduct,
  postAddProduct,
  getProductsList,
  postAddVariant,
  postEditVariant,
  quickUpdateVariantStock,
  toggleVariantStatus,
  softDeleteVariant,
  postEditProduct,
  toggleProductStatus,
  softDeleteProduct
} from '../controllers/productController.js';

// Stage 1: Add Base Product
router.get('/products/add', isAdminLoggedIn, getAddProduct);
router.post('/products/add', isAdminLoggedIn, postAddProduct);

// Stage 2: Product List & Variants Studio
router.get('/products', isAdminLoggedIn, getProductsList);
router.post('/products/edit/:id', isAdminLoggedIn, postEditProduct);
router.patch('/products/:id/toggle-status', isAdminLoggedIn, toggleProductStatus);
router.delete('/products/:id', isAdminLoggedIn, softDeleteProduct);

// Colorway Variants & Per-Size Stock Management
router.post('/products/:id/variants/add', isAdminLoggedIn, upload.array('images', 6), postAddVariant);
router.post('/products/:id/variants/edit/:variantId', isAdminLoggedIn, upload.array('images', 6), postEditVariant);
router.patch('/products/:id/variants/:variantId/stock', isAdminLoggedIn, quickUpdateVariantStock);
router.patch('/products/:id/variants/:variantId/toggle-status', isAdminLoggedIn, toggleVariantStatus);
router.delete('/products/:id/variants/:variantId', isAdminLoggedIn, softDeleteVariant);


export default router;