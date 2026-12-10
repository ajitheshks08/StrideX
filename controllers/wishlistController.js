import mongoose from 'mongoose';
import Wishlist from '../models/Wishlist.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';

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
    res.status(500).send('Failed to load wishlist.');
  }
};

// POST /wishlist/add (or /wishlist/toggle for catalog/product detail)
export const postAddToWishlist = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(401).json({
        success: false,
        redirect: '/login',
        message: 'Please sign in to save items to your wishlist.'
      });
    }

    const userId = req.session.user.id;
    const { productId, variantId, size } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product selected.' });
    }

    const product = await Product.findOne({ _id: productId, isDeleted: false, isListed: true });
    if (!product) {
      return res.status(404).json({ success: false, message: 'This product is currently unavailable.' });
    }

    const activeCategory = await Category.findOne({
      department: product.department,
      category: product.category,
      subCategory: product.subCategory,
      isDeleted: false,
      isListed: true
    });
    if (!activeCategory) {
      return res.status(400).json({ success: false, message: 'This product category is currently unavailable.' });
    }

    const liveVariants = (product.variants || []).filter(
      (v) => !v.isDeleted && !v.isDraft && v.isListed
    );
    if (liveVariants.length === 0) {
      return res.status(400).json({ success: false, message: 'No active colorways available for this product.' });
    }

    let resolvedVariant = liveVariants[0];
    if (variantId) {
      if (!mongoose.Types.ObjectId.isValid(variantId)) {
        return res.status(400).json({ success: false, message: 'Invalid colorway variant selected.' });
      }
      const found = liveVariants.find((v) => v._id.toString() === variantId.toString());
      if (!found) {
        return res.status(400).json({ success: false, message: 'Selected colorway is unavailable.' });
      }
      resolvedVariant = found;
    }

    const normalizedSize = size ? String(size).trim() : '';
    if (normalizedSize) {
      const validSize = (resolvedVariant.sizes || []).find((s) => s.size === normalizedSize);
      if (!validSize) {
        return res.status(400).json({ success: false, message: 'Selected UK size is invalid for this colorway.' });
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
      return res.status(400).json({
        success: false,
        alreadyExists: true,
        saved: true,
        wishlistCount: wishlist.products.length,
        message: normalizedSize
          ? `Already added: ${product.name} (${resolvedVariant.colorName}, ${normalizedSize}) is already in your wishlist.`
          : `Already added: ${product.name} (${resolvedVariant.colorName}) is already in your wishlist.`
      });
    }

    wishlist.products.unshift({
      productId: product._id,
      variantId: resolvedVariant._id,
      size: normalizedSize
    });

    await wishlist.save();

    return res.json({
      success: true,
      saved: true,
      wishlistCount: wishlist.products.length,
      message: normalizedSize
        ? `Added ${product.name} (${resolvedVariant.colorName}, ${normalizedSize}) to your wishlist!`
        : `Added ${product.name} (${resolvedVariant.colorName}) to your wishlist!`
    });
  } catch (error) {
    console.error('Add To Wishlist Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to add item to wishlist.' });
  }
};


// DELETE /wishlist/remove/:itemId
export const deleteWishlistItem = async (req, res) => {
  try {
    if (!req.session?.user?.id) {
      return res.status(401).json({ success: false, redirect: '/login', message: 'Please sign in first.' });
    }

    const userId = req.session.user.id;
    const { itemId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ success: false, message: 'Invalid wishlist item.' });
    }

    const wishlist = await Wishlist.findOne({ userId });
    if (!wishlist) {
      return res.status(404).json({ success: false, message: 'Wishlist not found.' });
    }

    const beforeCount = wishlist.products.length;
    wishlist.products = wishlist.products.filter((p) => p._id.toString() !== itemId);

    if (wishlist.products.length === beforeCount) {
      return res.status(404).json({ success: false, message: 'Item was not found in your wishlist.' });
    }

    await wishlist.save();

                                                                                                                      
    return res.json({
      success: true,
      wishlistCount: wishlist.products.length,
      message: 'Removed from your wishlist.'
    });
  } catch (error) {
    console.error('Remove Wishlist Item Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to remove item from wishlist.' });
  }
};




// if(email.req === users.email){
//   res.status(400).json({ success: false, message: 'This email is already registered' }); 
// }else{
//   // the user can proceed 
// }