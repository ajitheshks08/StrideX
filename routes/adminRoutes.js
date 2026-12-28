import express from 'express';
import multer from 'multer';
import * as adminController from '../controllers/adminController.js';
import * as adminOrderController from '../controllers/adminOrderController.js';
import * as adminCouponController from '../controllers/adminCouponController.js';
import { isAdminLoggedIn } from '../middlewares/authMiddleware.js';
import { authLimiter, otpLimiter } from '../middlewares/rateLimitMiddleware.js';
import upload from '../middlewares/upload.js';
import { verifyUploadedImages } from '../utils/imageFile.js';
import { COMMON_ERRORS, HTTP_STATUS } from '../utils/errorConstants.js';
import {
  getCategories,
  postAddCategory,
  postEditCategory,
  toggleCategoryStatus,
  softDeleteCategory,
  deleteDepartment,
  addSubCategory,
  editSubCategory,
  deleteSubCategory
} from '../controllers/categoryController.js';
import {
  getAddProduct,
  postAddProduct,
  getProductsList,
  getAdminProductDetail,
  postAddVariant,
  postEditVariant,
  quickUpdateVariantStock,
  toggleVariantStatus,
  softDeleteVariant,
  postEditProduct,
  toggleProductStatus,
  softDeleteProduct,
  publishDraftProduct
} from '../controllers/productController.js';
import { toggleReviewStatus } from '../controllers/reviewController.js';

const MAX_VARIANT_IMAGES = 6;
const router = express.Router();

const handleUpload = (mw) => (req, res, next) => {
  const handleResult = (err) => {
    if (!err) return next();

    const message =
      err instanceof multer.MulterError && err.code === 'LIMIT_FILE_COUNT'
        ? COMMON_ERRORS.TOO_MANY_VARIANT_FILES
        : err.message || COMMON_ERRORS.UPLOAD_FAILED;

    const wantsJson =
      req.xhr ||
      (req.headers.accept && req.headers.accept.includes('application/json')) ||
      req.headers['x-requested-with'] === 'XMLHttpRequest';

    if (wantsJson) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message });
    }

    req.session.errorMessage = message;
    return res.redirect(req.get('Referer') || '/admin/dashboard');
  };

  mw(req, res, (err) => (err ? handleResult(err) : verifyUploadedImages(req, res, handleResult)));
};

// Admin Root Path (/admin)
router.get('/', (req, res) => {
  if (req.session.admin && req.session.admin.role === 'admin') {
    return res.redirect('/admin/dashboard');
  }
  return res.redirect('/admin/login');
});

// Public Admin Routes
router.get('/login', adminController.getAdminLogin);
router.post('/login', authLimiter, adminController.postAdminLogin);
router.get('/forgot-password', adminController.getAdminForgotPassword);
router.post('/forgot-password', otpLimiter, adminController.postAdminForgotPassword);
router.post('/reset-password', adminController.postAdminResetPassword);

// Protected Admin Dashboard & Settings Routes
router.get('/dashboard', isAdminLoggedIn, adminController.getDashboard);
router.get('/reports/sales', isAdminLoggedIn, adminController.downloadSalesReport);
router.get('/settings', isAdminLoggedIn, adminController.getSettings);
router.post('/settings', isAdminLoggedIn, adminController.postSettings);

// Protected Admin User & Session Routes
router.get('/users', isAdminLoggedIn, adminController.getUsersList);
router.patch('/users/:id/toggle-block', isAdminLoggedIn, adminController.toggleBlockUser);
router.post('/logout', isAdminLoggedIn, adminController.adminLogout);

// Category Management
router.get('/categories', isAdminLoggedIn, getCategories);
router.post('/categories/add', isAdminLoggedIn, handleUpload(upload.single('bannerImage')), postAddCategory);
router.post('/categories/edit/:id', isAdminLoggedIn, handleUpload(upload.single('bannerImage')), postEditCategory);
router.patch('/categories/edit/:id', isAdminLoggedIn, handleUpload(upload.single('bannerImage')), postEditCategory);
router.patch('/categories/:id/toggle-status', isAdminLoggedIn, toggleCategoryStatus);
router.delete('/categories/department/:department', isAdminLoggedIn, deleteDepartment);
router.delete('/categories/:id', isAdminLoggedIn, softDeleteCategory);
router.post('/categories/:id/subcategories', isAdminLoggedIn, addSubCategory);
router.patch('/categories/subcategories/:id', isAdminLoggedIn, editSubCategory);
router.delete('/categories/subcategories/:id', isAdminLoggedIn, deleteSubCategory);

// Add Product & Draft Publishing
router.get('/products/add', isAdminLoggedIn, getAddProduct);
router.post('/products/add', isAdminLoggedIn, handleUpload(upload.any()), postAddProduct);
router.patch('/products/:id/publish-draft', isAdminLoggedIn, publishDraftProduct);

// Product List & Base Product Management
router.get('/products', isAdminLoggedIn, getProductsList);
router.get('/products/:id', isAdminLoggedIn, getAdminProductDetail);
router.patch('/reviews/:id/toggle-status', isAdminLoggedIn, toggleReviewStatus);
router.post('/products/edit/:id', isAdminLoggedIn, postEditProduct);
router.patch('/products/edit/:id', isAdminLoggedIn, postEditProduct);
router.patch('/products/:id/toggle-status', isAdminLoggedIn, toggleProductStatus);
router.delete('/products/:id', isAdminLoggedIn, softDeleteProduct);

// Colorway Variants & Per-Size Stock Management
router.post(
  '/products/:id/variants/add',
  isAdminLoggedIn,
  handleUpload(upload.array('images', MAX_VARIANT_IMAGES)),
  postAddVariant
);
router.post(
  '/products/:id/variants/edit/:variantId',
  isAdminLoggedIn,
  handleUpload(upload.array('images', MAX_VARIANT_IMAGES)),
  postEditVariant
);
router.patch(
  '/products/:id/variants/edit/:variantId',
  isAdminLoggedIn,
  handleUpload(upload.array('images', MAX_VARIANT_IMAGES)),
  postEditVariant
);
router.patch('/products/:id/variants/:variantId/stock', isAdminLoggedIn, quickUpdateVariantStock);
router.patch('/products/:id/variants/:variantId/toggle-status', isAdminLoggedIn, toggleVariantStatus);
router.delete('/products/:id/variants/:variantId', isAdminLoggedIn, softDeleteVariant);

// Admin Order & Return Management
router.get('/orders', isAdminLoggedIn, adminOrderController.getAdminOrders);
router.get('/orders/:orderId', isAdminLoggedIn, adminOrderController.getAdminOrderDetail);
router.patch('/orders/:orderId/status', isAdminLoggedIn, adminOrderController.updateAdminOrderStatus);
router.post('/orders/:orderId/status', isAdminLoggedIn, adminOrderController.updateAdminOrderStatus);
router.patch('/orders/:orderId/return-review', isAdminLoggedIn, adminOrderController.reviewOrderReturn);
router.post('/orders/:orderId/return-review', isAdminLoggedIn, adminOrderController.reviewOrderReturn);

// Admin Coupons & Offers Management
router.get('/coupons', isAdminLoggedIn, adminCouponController.getAdminCoupons);
router.get('/coupons/new', isAdminLoggedIn, adminCouponController.getNewAdminCoupon);
router.post('/coupons', isAdminLoggedIn, adminCouponController.createAdminCoupon);
router.patch('/coupons/:id/toggle', isAdminLoggedIn, adminCouponController.toggleAdminCoupon);
router.delete('/coupons/:id', isAdminLoggedIn, adminCouponController.deleteAdminCoupon);

export default router;