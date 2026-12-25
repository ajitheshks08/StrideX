import mongoose from 'mongoose';
import Wishlist from '../models/Wishlist.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';
import {
  HTTP_STATUS,
  WISHLIST_ERRORS,
  WISHLIST_MESSAGES
} from '../utils/errorConstants.js';

// GET /wishlist
export const getWishlistPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const [freshUser, wishlist] = await Promise.all([
      User.findById(userId).lean(),
      Wishlist.findOne({ userId }).lean()
    ]);

    const currentUser = freshUser || req.session.user;
    if (freshUser) {
      req.session.user.name = freshUser.name;
      req.session.user.email = freshUser.email;
      req.session.user.profileImage = freshUser.profileImage;
    }

    const wishlistProducts = [];
    if (wishlist && Array.isArray(wishlist.products) && wishlist.products.length > 0) {
      for (const entry of wishlist.products) {
        const prod = await Product.findOne({ _id: entry.productId, isDeleted: false, isListed: true });
        if (!prod) continue;

        const liveVariants = (prod.variants || []).filter(
          (v) => !v.isDeleted && !v.isDraft && v.isListed && Array.isArray(v.images) && v.images.length > 0
        );
        if (liveVariants.length === 0) continue;

        const targetVariant =
          (entry.variantId && liveVariants.find((v) => v._id.toString() === entry.variantId.toString())) ||
          liveVariants[0];

        const thumbObj = targetVariant.images.find((im) => im.isThumbnail) || targetVariant.images[0];
        const regPrice = targetVariant.regularPrice || prod.regularPrice;
        const salePrice = targetVariant.salePrice || prod.salePrice || regPrice;

        const availableSizes = (targetVariant.sizes || [])
          .filter((s) => (s.stock || 0) > 0)
          .map((s) => ({
            size: s.size,
            stock: s.stock || 0
          }));

        wishlistProducts.push({
          wishlistItemId: entry._id,
          _id: prod._id,
          name: prod.name,
          department: prod.department,
          subCategory: prod.subCategory,
          variantId: targetVariant._id,
          colorName: targetVariant.colorName,
          savedSize: entry.size || '',
          sizes: availableSizes,
          thumbnailUrl: thumbObj?.url || '/images/default-category.png',
          displayRegularPrice: regPrice,
          displaySalePrice: salePrice
        });
      }
    }

    res.render('user/wishlist', {
      user: currentUser,
      wishlistProducts
    });
  } catch (error) {
    console.error('Get Wishlist Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).send(WISHLIST_ERRORS.LOAD_FAILED);
  }
};

// POST /wishlist/add (or /wishlist/toggle for catalog/product detail)
export const postAddToWishlist = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).json({
        success: false,
        redirect: '/login',
        message: WISHLIST_ERRORS.SIGN_IN_REQUIRED
      });
    }

    const userId = req.session.user.id;
    const { productId, variantId, size } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.INVALID_PRODUCT });
    }

    const product = await Product.findOne({ _id: productId, isDeleted: false, isListed: true });
    if (!product) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: WISHLIST_ERRORS.PRODUCT_UNAVAILABLE });
    }

    const activeCategory = await Category.findOne({
      department: product.department,
      category: product.category,
      subCategory: product.subCategory,
      isDeleted: false,
      isListed: true
    });
    if (!activeCategory) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.CATEGORY_UNAVAILABLE });
    }

    const liveVariants = (product.variants || []).filter(
      (v) => !v.isDeleted && !v.isDraft && v.isListed
    );
    if (liveVariants.length === 0) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.NO_ACTIVE_VARIANTS });
    }

    let resolvedVariant = liveVariants[0];
    if (variantId) {
      if (!mongoose.Types.ObjectId.isValid(variantId)) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.INVALID_VARIANT });
      }
      const found = liveVariants.find((v) => v._id.toString() === variantId.toString());
      if (!found) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.COLORWAY_UNAVAILABLE });
      }
      resolvedVariant = found;
    }

    const normalizedSize = size ? String(size).trim() : '';
    if (normalizedSize) {
      const validSize = (resolvedVariant.sizes || []).find((s) => s.size === normalizedSize);
      if (!validSize) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.INVALID_SIZE });
      }
    }

    let wishlist = await Wishlist.findOne({ userId });
    if (!wishlist) {
      wishlist = new Wishlist({ userId, products: [] });
    }

    // Check exact match: same product + same variant + same size
    const isExactDuplicate = wishlist.products.some((item) => {
      const sameProd = item.productId.toString() === product._id.toString();
      const itemVarStr = item.variantId ? item.variantId.toString() : '';
      const targetVarStr = resolvedVariant._id.toString();
      const sameVar = itemVarStr === targetVarStr;
      const sameSize = (item.size || '') === normalizedSize;
      return sameProd && sameVar && sameSize;
    });

    if (isExactDuplicate) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        alreadyExists: true,
        saved: true,
        wishlistCount: wishlist.products.length,
        message: WISHLIST_ERRORS.alreadyExistsMessage(product.name, resolvedVariant.colorName, normalizedSize)
      });
    }

    wishlist.products.unshift({
      productId: product._id,
      variantId: resolvedVariant._id,
      size: normalizedSize
    });

    await wishlist.save();

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      saved: true,
      wishlistCount: wishlist.products.length,
      message: WISHLIST_MESSAGES.addedToWishlist(product.name, resolvedVariant.colorName, normalizedSize)
    });
  } catch (error) {
    console.error('Add To Wishlist Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: WISHLIST_ERRORS.ADD_FAILED });
  }
};

// DELETE /wishlist/remove/:itemId
export const deleteWishlistItem = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).json({
        success: false,
        redirect: '/login',
        message: WISHLIST_ERRORS.SIGN_IN_FIRST
      });
    }

    const userId = req.session.user.id;
    const { itemId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: WISHLIST_ERRORS.INVALID_ITEM });
    }

    const wishlist = await Wishlist.findOne({ userId });
    if (!wishlist) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: WISHLIST_ERRORS.WISHLIST_NOT_FOUND });
    }

    const beforeCount = wishlist.products.length;
    wishlist.products = wishlist.products.filter((p) => p._id.toString() !== itemId);

    if (wishlist.products.length === beforeCount) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: WISHLIST_ERRORS.ITEM_NOT_FOUND });
    }

    await wishlist.save();

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      wishlistCount: wishlist.products.length,
      message: WISHLIST_MESSAGES.removedFromWishlist()
    });
  } catch (error) {
    console.error('Remove Wishlist Item Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: WISHLIST_ERRORS.REMOVE_FAILED });
  }
};