import mongoose from 'mongoose';
import Cart from '../models/Cart.js';
import Wishlist from '../models/Wishlist.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import {
  CART_ERRORS,
  CART_MESSAGES,
  HTTP_STATUS
} from '../utils/errorConstants.js';
import { FREE_SHIPPING_THRESHOLD, getOrderCharges } from '../utils/pricing.js';

const MAX_QTY_PER_ITEM = 5;
const MIN_QTY_PER_ITEM = 1;

// Helper: Inline backend validation for product, variant & size stock
const resolveProductVariantSize = async (productId, variantId, size) => {
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    return { error: CART_ERRORS.INVALID_PRODUCT };
  }

  const product = await Product.findOne({ _id: productId, isDeleted: false, isListed: true });
  if (!product) {
    return { error: CART_ERRORS.PRODUCT_UNAVAILABLE };
  }

  const activeCategory = await Category.findOne({
    department: product.department,
    category: product.category,
    subCategory: product.subCategory,
    isDeleted: false,
    isListed: true
  });
  if (!activeCategory) {
    return { error: CART_ERRORS.CATEGORY_UNAVAILABLE };
  }

  const variant = variantId
    ? product.variants.id(variantId)
    : product.variants.find((v) => !v.isDeleted && !v.isDraft && v.isListed);

  if (!variant || variant.isDeleted || variant.isDraft || !variant.isListed) {
    return { error: CART_ERRORS.COLORWAY_UNAVAILABLE };
  }

  if (!size || !String(size).trim()) {
    return { error: CART_ERRORS.INVALID_SIZE };
  }

  const sizeObj = (variant.sizes || []).find((s) => s.size === String(size).trim());
  if (!sizeObj) {
    return { error: CART_ERRORS.INVALID_SIZE };
  }
  if ((sizeObj.stock || 0) <= 0) {
    return { error: CART_ERRORS.outOfStockMessage(size, variant.colorName) };
  }

  return { product, variant, sizeObj };
};

// GET /cart
export const getCartPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const cart = await Cart.findOne({ userId });

    const enrichedItems = [];
    let subtotal = 0;
    let totalMrp = 0;
    let hasStockIssue = false;
    const cartProductIds = [];

    if (cart && cart.items.length > 0) {
      for (const item of cart.items) {
        cartProductIds.push(item.productId);
        const prod = await Product.findById(item.productId);
        if (!prod || prod.isDeleted || !prod.isListed) {
          hasStockIssue = true;
          enrichedItems.push({
            _id: item._id,
            unavailable: true,
            reason: CART_ERRORS.UNAVAILABLE_PRODUCT_REASON,
            name: CART_ERRORS.UNAVAILABLE_ITEM_NAME,
            quantity: item.quantity
          });
          continue;
        }

        const variant = prod.variants.id(item.variantId);
        if (!variant || variant.isDeleted || variant.isDraft || !variant.isListed) {
          hasStockIssue = true;
          enrichedItems.push({
            _id: item._id,
            unavailable: true,
            reason: CART_ERRORS.UNAVAILABLE_VARIANT_REASON,
            name: prod.name,
            quantity: item.quantity
          });
          continue;
        }

        const sizeObj = (variant.sizes || []).find((s) => s.size === item.size);
        const availableStock = sizeObj ? sizeObj.stock || 0 : 0;
        const thumbObj = variant.images?.find((img) => img.isThumbnail) || variant.images?.[0];
        const regPrice = variant.regularPrice || prod.regularPrice;
        const salePrice = variant.salePrice || prod.salePrice || regPrice;

        if (availableStock <= 0 || item.quantity > availableStock) {
          hasStockIssue = true;
        }

        const lineTotal = salePrice * item.quantity;
        const lineMrp = regPrice * item.quantity;
        if (availableStock > 0) {
          subtotal += lineTotal;
          totalMrp += lineMrp;
        }

        enrichedItems.push({
          _id: item._id,
          productId: prod._id,
          variantId: variant._id,
          name: prod.name,
          colorName: variant.colorName,
          size: item.size,
          quantity: item.quantity,
          availableStock,
          unavailable: availableStock <= 0,
          reason:
            availableStock <= 0
              ? CART_ERRORS.OUT_OF_STOCK_REASON
              : item.quantity > availableStock
                ? CART_ERRORS.onlyLeftReason(availableStock)
                : null,
          thumbnailUrl: thumbObj?.url || '/images/default-category.png',
          regularPrice: regPrice,
          salePrice,
          lineTotal
        });
      }
    }

    const recRaw = await Product.find({
      _id: { $nin: cartProductIds },
      isDeleted: false,
      isListed: true
    })
      .sort({ createdAt: -1 })
      .limit(8);

    const recommendedProducts = recRaw
      .map((doc) => {
        const p = doc.toObject();
        const liveVars = (p.variants || []).filter(
          (v) => !v.isDeleted && !v.isDraft && v.isListed && Array.isArray(v.images) && v.images.length > 0
        );
        if (liveVars.length === 0) return null;
        const primary = liveVars[0];
        const thumb = primary.images.find((im) => im.isThumbnail) || primary.images[0];
        const regPrice = primary.regularPrice || p.regularPrice;
        const salePrice = primary.salePrice || p.salePrice || regPrice;
        return {
          ...p,
          thumbnailUrl: thumb?.url || '/images/default-category.png',
          displayRegularPrice: regPrice,
          displaySalePrice: salePrice,
          discountPercent: regPrice > salePrice ? Math.round(((regPrice - salePrice) / regPrice) * 100) : 0
        };
      })
      .filter(Boolean)
      .slice(0, 4);

    const totalDiscount = Math.max(0, totalMrp - subtotal);
    const { shippingCharge: shippingFee, handlingFee } = getOrderCharges(subtotal);
    const grandTotal = subtotal + shippingFee + handlingFee;

    res.render('user/cart', {
      user: req.session.user,
      items: enrichedItems,
      subtotal,
      totalMrp,
      totalDiscount,
      shippingFee,
      handlingFee,
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      grandTotal,
      hasStockIssue,
      recommendedProducts,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Cart Error:', error);
    res.status(HTTP_STATUS.SERVER_ERROR).send(CART_ERRORS.LOAD_FAILED);
  }
};

// POST /cart/add (JSON API)
export const postAddToCart = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(HTTP_STATUS.UNAUTHORIZED).json({
        success: false,
        redirect: '/login',
        message: CART_ERRORS.SIGN_IN_REQUIRED
      });
    }

    const userId = req.session.user.id;
    const { productId, variantId, size, fromWishlist, wishlistItemId } = req.body;
    const requestedQty = parseInt(req.body.quantity, 10) || MIN_QTY_PER_ITEM;

    if (requestedQty < MIN_QTY_PER_ITEM || requestedQty > MAX_QTY_PER_ITEM) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: CART_ERRORS.invalidQtyRange(MAX_QTY_PER_ITEM)
      });
    }

    const { error, product, variant, sizeObj } = await resolveProductVariantSize(productId, variantId, size);
    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: error });
    }

    let cart = await Cart.findOne({ userId });
    if (!cart) {
      cart = new Cart({ userId, items: [] });
    }

    const existingItem = cart.items.find(
      (i) =>
        i.productId.toString() === product._id.toString() &&
        i.variantId.toString() === variant._id.toString() &&
        i.size === sizeObj.size
    );

    const currentInCart = existingItem ? existingItem.quantity : 0;
    const newQty = currentInCart + requestedQty;
    const maxAllowed = Math.min(MAX_QTY_PER_ITEM, sizeObj.stock);

    if (newQty > maxAllowed) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: CART_ERRORS.maxStockOrLimitMessage(sizeObj.stock, MAX_QTY_PER_ITEM, sizeObj.size)
      });
    }

    if (existingItem) {
      existingItem.quantity = newQty;
    } else {
      cart.items.push({
        productId: product._id,
        variantId: variant._id,
        size: sizeObj.size,
        quantity: requestedQty
      });
    }

    await cart.save();

    // ONLY remove from Wishlist if user explicitly moved it to cart from the Wishlist page
    if (fromWishlist === true || fromWishlist === 'true') {
      if (wishlistItemId && mongoose.Types.ObjectId.isValid(wishlistItemId)) {
        await Wishlist.updateOne(
          { userId },
          { $pull: { products: { _id: wishlistItemId } } }
        );
      } else {
        await Wishlist.updateOne(
          { userId },
          { $pull: { products: { productId: product._id, variantId: variant._id } } }
        );
      }
    }

    const cartCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);
    return res.status(HTTP_STATUS.OK).json({
      success: true,
      message: CART_MESSAGES.addedToCart(product.name, variant.colorName, sizeObj.size),
      cartCount
    });
  } catch (error) {
    console.error('Add to Cart Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CART_ERRORS.ADD_FAILED });
  }
};

// PATCH /cart/update/:itemId
export const patchCartItemQty = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { itemId } = req.params;
    const action = req.body.action;

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CART_ERRORS.INVALID_ITEM });
    }

    if (!['inc', 'dec'].includes(action)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CART_ERRORS.INVALID_ACTION });
    }

    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CART_ERRORS.CART_NOT_FOUND });

    const item = cart.items.id(itemId);
    if (!item) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CART_ERRORS.ITEM_NOT_FOUND });

    if (action === 'dec') {
      if (item.quantity <= MIN_QTY_PER_ITEM) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CART_ERRORS.MIN_QTY_REACHED });
      }
      item.quantity -= 1;
    } else if (action === 'inc') {
      const { error, sizeObj } = await resolveProductVariantSize(item.productId, item.variantId, item.size);
      if (error) return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: error });

      const maxAllowed = Math.min(MAX_QTY_PER_ITEM, sizeObj.stock);
      if (item.quantity >= maxAllowed) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          message: CART_ERRORS.maxStockOrLimitMessage(sizeObj.stock, MAX_QTY_PER_ITEM)
        });
      }
      item.quantity += 1;
    }

    await cart.save();
    return res.status(HTTP_STATUS.OK).json({ success: true });
  } catch (error) {
    console.error('Update Cart Qty Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CART_ERRORS.UPDATE_QTY_FAILED });
  }
};

// DELETE /cart/remove/:itemId
export const deleteCartItem = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { itemId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CART_ERRORS.INVALID_ITEM });
    }

    await Cart.updateOne({ userId }, { $pull: { items: { _id: itemId } } });
    return res.status(HTTP_STATUS.OK).json({ success: true });
  } catch (error) {
    console.error('Remove Cart Item Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CART_ERRORS.REMOVE_ITEM_FAILED });
  }
};