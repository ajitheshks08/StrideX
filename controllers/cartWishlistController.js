import mongoose from 'mongoose';
import Cart from '../models/Cart.js';
import Wishlist from '../models/Wishlist.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';

const MAX_QTY_PER_ITEM = 5;

// Helper: Validate product, variant & size stock
const resolveProductVariantSize = async (productId, variantId, size) => {
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    return { error: 'Invalid product selected.' };
  }

  const product = await Product.findOne({ _id: productId, isDeleted: false, isListed: true });
  if (!product) {
    return { error: 'This product is currently unavailable or unlisted.' };
  }

  const activeCategory = await Category.findOne({
    department: product.department,
    category: product.category,
    subCategory: product.subCategory,
    isDeleted: false,
    isListed: true
  });
  if (!activeCategory) {
    return { error: 'This product category is currently unavailable.' };
  }

  const variant = variantId
    ? product.variants.id(variantId)
    : product.variants.find((v) => !v.isDeleted && !v.isDraft && v.isListed);

  if (!variant || variant.isDeleted || variant.isDraft || !variant.isListed) {
    return { error: 'Selected colorway is no longer available.' };
  }

  const sizeObj = (variant.sizes || []).find((s) => s.size === size);
  if (!sizeObj) {
    return { error: 'Please select a valid UK size.' };
  }
  if ((sizeObj.stock || 0) <= 0) {
    return { error: `Size ${size} in ${variant.colorName} is out of stock.` };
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
            reason: 'Product is no longer available',
            name: 'Unavailable Item',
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
            reason: 'Colorway is no longer available',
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
              ? 'Out of Stock'
              : item.quantity > availableStock
                ? `Only ${availableStock} left`
                : null,
          thumbnailUrl: thumbObj?.url || '/images/default-category.png',
          regularPrice: regPrice,
          salePrice,
          lineTotal
        });
      }
    }

    // "You May Also Like" 4-column recommendations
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
    const shippingFee = 0; // Free shipping matching Figma
    const grandTotal = subtotal + shippingFee;

    res.render('user/cart', {
      user: req.session.user,
      items: enrichedItems,
      subtotal,
      totalMrp,
      totalDiscount,
      shippingFee,
      grandTotal,
      hasStockIssue,
      recommendedProducts
    });
  } catch (error) {
    console.error('Get Cart Error:', error);
    res.status(500).send('Failed to load shopping cart.');
  }
};

// POST /cart/add (JSON API)
export const postAddToCart = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(401).json({
        success: false,
        redirect: '/login',
        message: 'Please sign in to add items to your cart.'
      });
    }

    const userId = req.session.user.id;
    const { productId, variantId, size } = req.body;
    const requestedQty = Math.max(1, parseInt(req.body.quantity, 10) || 1);

    const { error, product, variant, sizeObj } = await resolveProductVariantSize(productId, variantId, size);
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    let cart = await Cart.findOne({ userId });
    if (!cart) {
      cart = new Cart({ userId, items: [] });
    }

    const existingItem = cart.items.find(
      (i) =>
        i.productId.toString() === product._id.toString() &&
        i.variantId.toString() === variant._id.toString() &&
        i.size === size
    );

    const currentInCart = existingItem ? existingItem.quantity : 0;
    const newQty = currentInCart + requestedQty;
    const maxAllowed = Math.min(MAX_QTY_PER_ITEM, sizeObj.stock);

    if (newQty > maxAllowed) {
      return res.status(400).json({
        success: false,
        message:
          sizeObj.stock < MAX_QTY_PER_ITEM
            ? `Only ${sizeObj.stock} pair(s) available in stock for ${size}.`
            : `Maximum ${MAX_QTY_PER_ITEM} pairs allowed per item.`
      });
    }

    if (existingItem) {
      existingItem.quantity = newQty;
    } else {
      cart.items.push({
        productId: product._id,
        variantId: variant._id,
        size,
        quantity: requestedQty
      });
    }

    await cart.save();

    // Automatically remove from Wishlist when added to Cart
    await Wishlist.updateOne(
      { userId },
      { $pull: { products: { productId: product._id } } }
    );

    const cartCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);
    return res.json({
      success: true,
      message: `Added ${product.name} (${variant.colorName}, ${size}) to your cart!`,
      cartCount
    });
  } catch (error) {
    console.error('Add to Cart Error:', error);
    return res.status(500).json({ success: false, message: 'Could not add item to cart.' });
  }
};

// PATCH /cart/update/:itemId
export const patchCartItemQty = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { itemId } = req.params;
    const action = req.body.action; // 'inc' or 'dec'

    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found.' });

    const item = cart.items.id(itemId);
    if (!item) return res.status(404).json({ success: false, message: 'Cart item not found.' });

    if (action === 'dec') {
      if (item.quantity <= 1) {
        return res.status(400).json({ success: false, message: 'Minimum quantity is 1.' });
      }
      item.quantity -= 1;
    } else if (action === 'inc') {
      const { error, sizeObj } = await resolveProductVariantSize(item.productId, item.variantId, item.size);
      if (error) return res.status(400).json({ success: false, message: error });

      const maxAllowed = Math.min(MAX_QTY_PER_ITEM, sizeObj.stock);
      if (item.quantity >= maxAllowed) {
        return res.status(400).json({
          success: false,
          message:
            sizeObj.stock < MAX_QTY_PER_ITEM
              ? `Only ${sizeObj.stock} pair(s) available in stock.`
              : `Maximum ${MAX_QTY_PER_ITEM} pairs allowed per item.`
        });
      }
      item.quantity += 1;
    }

    await cart.save();
    return res.json({ success: true });
  } catch (error) {
    console.error('Update Cart Qty Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update quantity.' });
  }
};

// DELETE /cart/remove/:itemId
export const deleteCartItem = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { itemId } = req.params;

    await Cart.updateOne({ userId }, { $pull: { items: { _id: itemId } } });
    return res.json({ success: true });
  } catch (error) {
    console.error('Remove Cart Item Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to remove item.' });
  }
};

// GET /wishlist
export const getWishlistPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const wishlist = await Wishlist.findOne({ userId }).lean();

    const wishlistProducts = [];
    if (wishlist && wishlist.products.length > 0) {
      for (const entry of wishlist.products) {
        const prod = await Product.findOne({ _id: entry.productId, isDeleted: false, isListed: true });
        if (!prod) continue;

        const liveVariants = (prod.variants || []).filter(
          (v) => !v.isDeleted && !v.isDraft && v.isListed && Array.isArray(v.images) && v.images.length > 0
        );
        if (liveVariants.length === 0) continue;

        const primary = liveVariants[0];
        const thumbObj = primary.images.find((im) => im.isThumbnail) || primary.images[0];
        const regPrice = primary.regularPrice || prod.regularPrice;
        const salePrice = primary.salePrice || prod.salePrice || regPrice;

        wishlistProducts.push({
          _id: prod._id,
          name: prod.name,
          department: prod.department,
          subCategory: prod.subCategory,
          primaryVariantId: primary._id,
          colorName: primary.colorName,
          sizes: (primary.sizes || []).filter((s) => (s.stock || 0) > 0),
          thumbnailUrl: thumbObj?.url || '/images/default-category.png',
          displayRegularPrice: regPrice,
          displaySalePrice: salePrice
        });
      }
    }

    res.render('user/wishlist', {
      user: req.session.user,
      wishlistProducts
    });
  } catch (error) {
    console.error('Get Wishlist Error:', error);
    res.status(500).send('Failed to load wishlist.');
  }
};

// POST /wishlist/toggle (JSON API)
export const postToggleWishlist = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(401).json({
        success: false,
        redirect: '/login',
        message: 'Please sign in to save items to your wishlist.'
      });
    }

    const userId = req.session.user.id;
    const { productId } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product.' });
    }

    let wishlist = await Wishlist.findOne({ userId });
    if (!wishlist) {
      wishlist = new Wishlist({ userId, products: [] });
    }

    const idx = wishlist.products.findIndex((p) => p.productId.toString() === productId);
    let saved = false;

    if (idx > -1) {
      wishlist.products.splice(idx, 1);
      saved = false;
    } else {
      wishlist.products.unshift({ productId });
      saved = true;
    }

    await wishlist.save();
    return res.json({
      success: true,
      saved,
      wishlistCount: wishlist.products.length,
      message: saved ? 'Saved to your wishlist!' : 'Removed from your wishlist.'
    });
  } catch (error) {
    console.error('Toggle Wishlist Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update wishlist.' });
  }
};