import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Order from '../models/Order.js';
import Review from '../models/Review.js';
import { buildTaxonomy, escapeRegex, findSubCategory } from '../utils/categoryHelper.js';
import { getProductRating, getRatingMap } from '../utils/reviewHelper.js';
import { LOW_STOCK_LIMIT, getItemSales, getProductStock, isSaleOrder } from '../utils/salesReport.js';
import {
  COMMON_ERRORS,
  HTTP_STATUS,
  PRODUCT_ERRORS,
  PRODUCT_MESSAGES
} from '../utils/errorConstants.js';

const RECENT_PRODUCT_ORDERS_LIMIT = 8;

const removeFiles = (files = []) => {
  files.forEach((f) => {
    if (f?.path) fs.unlink(f.path, () => {});
  });
};

const wantsJson = (req) =>
  req.xhr ||
  (req.headers.accept && req.headers.accept.includes('application/json')) ||
  req.headers['x-requested-with'] === 'XMLHttpRequest';

const normalizeVariantEntries = (variants) => {
  if (!variants) return [];
  if (Array.isArray(variants)) {
    return variants
      .map((val, idx) => (val ? [String(idx), val] : null))
      .filter(Boolean);
  }
  if (typeof variants === 'object') {
    return Object.entries(variants);
  }
  return [];
};

const hasDuplicateVariantName = (variants = [], colorName = '', excludeVariantId = null) => {
  const target = String(colorName || '').trim().toLowerCase();
  if (!target) return false;

  return (variants || []).some((v) => {
    if (!v || v.isDeleted) return false;
    if (excludeVariantId && v._id && v._id.toString() === excludeVariantId.toString()) {
      return false;
    }
    return String(v.colorName || '').trim().toLowerCase() === target;
  });
};

const processUploadedImages = async (files = [], thumbnailIndex = 0) => {
  const processed = [];
  const safeThumbIdx = Math.max(0, Math.min(files.length - 1, parseInt(thumbnailIndex, 10) || 0));

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const processedName = `prod-${Date.now()}-${Math.round(Math.random() * 1e6)}.webp`;
    const outputPath = path.join(process.cwd(), 'public', 'images', processedName);

    await sharp(file.path)
      .resize(800, 800, { fit: 'cover' })
      .webp({ quality: 85 })
      .toFile(outputPath);

    fs.unlink(file.path, () => {});
    processed.push({
      url: '/images/' + processedName,
      isThumbnail: i === safeThumbIdx
    });
  }
  return processed;
};

// GET /admin/products/add
export const getAddProduct = async (req, res) => {
  try {
    const [activeCategories, rawDraftProducts] = await Promise.all([
      Category.find({ isDeleted: false, isListed: true }).sort({
        department: 1,
        category: 1,
        subCategory: 1
      }),
      Product.find({
        isDeleted: false,
        $or: [
          { isListed: false },
          { variants: { $elemMatch: { isDeleted: false, isDraft: true } } }
        ]
      })
        .sort({ createdAt: -1 })
        .lean()
    ]);

    const draftProducts = rawDraftProducts.map((dp) => ({
      ...dp,
      variants: (dp.variants || []).filter((v) => !v.isDeleted)
    }));

    const dbTaxonomy = buildTaxonomy(activeCategories);

    const oldInput = req.session.oldProductInput || {};
    delete req.session.oldProductInput;

    return res.render('admin/addProduct', {
      dbTaxonomy,
      hasCategories: activeCategories.length > 0,
      draftProducts,
      oldInput,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Add Product Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).send(PRODUCT_ERRORS.LOAD_ADD_PAGE_FAILED);
  }
};

// POST /admin/products/add
export const postAddProduct = async (req, res) => {
  const allFiles = Array.isArray(req.files) ? req.files : [];
  try {
    const {
      name,
      description,
      highlights,
      department,
      category,
      subCategory,
      regularPrice,
      salePrice,
      publishAction,
      variants
    } = req.body;

    const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
      removeFiles(allFiles);
      if (wantsJson(req)) {
        return res.status(status).json({ success: false, message: msg });
      }
      req.session.errorMessage = msg;
      req.session.oldProductInput = req.body;
      return res.redirect('/admin/products/add');
    };

    if (!name || name.trim().length < 2 || name.trim().length > 80) {
      return fail(PRODUCT_ERRORS.INVALID_NAME);
    }
    if (!description || description.trim().length < 10) {
      return fail(PRODUCT_ERRORS.INVALID_DESCRIPTION);
    }
    if (!department || !category || !subCategory || subCategory.trim().length < 2) {
      return fail(PRODUCT_ERRORS.MISSING_TAXONOMY);
    }

    const categoryDoc = await findSubCategory(department, category, subCategory);
    if (!categoryDoc) {
      return fail(PRODUCT_ERRORS.UNKNOWN_SUBCATEGORY);
    }

    const regPrice = parseFloat(regularPrice);
    const sPrice = salePrice !== undefined && salePrice !== '' ? parseFloat(salePrice) : regPrice;
    if (isNaN(regPrice) || regPrice <= 0) {
      return fail(PRODUCT_ERRORS.INVALID_BASE_REG_PRICE);
    }
    if (isNaN(sPrice) || sPrice < 0 || sPrice > regPrice) {
      return fail(PRODUCT_ERRORS.INVALID_BASE_SALE_PRICE);
    }

    const variantEntries = normalizeVariantEntries(variants);
    if (variantEntries.length === 0) {
      return fail(PRODUCT_ERRORS.NO_VARIANTS);
    }

    const catCode = category.trim().slice(0, 3).toUpperCase();
    const randCode = String(Math.floor(10 + Math.random() * 89));
    const baseSku = `STX-${catCode}-${randCode}`;

    const builtVariants = [];
    const seenVariantNames = new Set();
    const saveAsDraft = publishAction === 'draft';

    for (const [vKey, vData] of variantEntries) {
      const cleanColor = (vData?.colorName || '').trim();
      if (!cleanColor) {
        return fail(PRODUCT_ERRORS.MISSING_COLOR_NAME);
      }

      const colorKey = cleanColor.toLowerCase();
      if (seenVariantNames.has(colorKey)) {
        return fail(PRODUCT_ERRORS.duplicateVariantInProduct(cleanColor));
      }
      seenVariantNames.add(colorKey);

      const vReg = vData.regularPrice !== undefined && vData.regularPrice !== ''
        ? parseFloat(vData.regularPrice)
        : regPrice;
      const vSale = vData.salePrice !== undefined && vData.salePrice !== ''
        ? parseFloat(vData.salePrice)
        : sPrice;

      if (isNaN(vReg) || vReg <= 0) {
        return fail(PRODUCT_ERRORS.invalidVariantRegPriceForColor(cleanColor));
      }
      if (isNaN(vSale) || vSale < 0 || vSale > vReg) {
        return fail(PRODUCT_ERRORS.invalidVariantSalePriceForColor(cleanColor));
      }

      const variantFiles = allFiles.filter((f) => f.fieldname === `variantImages_${vKey}`);
      if (variantFiles.length < 3 || variantFiles.length > 6) {
        return fail(PRODUCT_ERRORS.invalidVariantPhotoCountForColor(cleanColor));
      }

      const sizeArr = Array.isArray(vData.sizes) ? vData.sizes : vData.sizes ? [vData.sizes] : [];
      const stockArr = Array.isArray(vData.stocks) ? vData.stocks : vData.stocks ? [vData.stocks] : [];
      const colorCode = cleanColor.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';

      const sizeEntries = [];
      for (let idx = 0; idx < sizeArr.length; idx++) {
        const cleanSz = (sizeArr[idx] || '').trim().toUpperCase();
        const qty = parseInt(stockArr[idx], 10);
        if (cleanSz) {
          if (isNaN(qty) || qty < 0) {
            return fail(PRODUCT_ERRORS.invalidSizeStockForColor(cleanSz, cleanColor));
          }
          sizeEntries.push({
            size: cleanSz,
            sku: `${baseSku}-${colorCode}-${cleanSz.replace(/\s+/g, '')}`,
            stock: qty
          });
        }
      }

      if (sizeEntries.length === 0) {
        return fail(PRODUCT_ERRORS.noSizesForColor(cleanColor));
      }

      const processedImages = await processUploadedImages(variantFiles, vData.thumbnailIndex || 0);
      const vFeatured = vData.isFeatured === 'on' || vData.isFeatured === 'true' || vData.isFeatured === true;

      builtVariants.push({
        colorName: cleanColor,
        colorHex: vData.colorHex || '#2E3132',
        regularPrice: vReg,
        salePrice: vSale,
        images: processedImages,
        sizes: sizeEntries,
        isFeatured: vFeatured,
        isDraft: saveAsDraft,
        isListed: !saveAsDraft
      });
    }

    const anyFeatured = builtVariants.some((v) => v.isFeatured);
    const anyListed = builtVariants.some((v) => !v.isDraft && v.isListed);

    const newProduct = await Product.create({
      name: name.trim(),
      sku: baseSku,
      description: description.trim(),
      highlights: highlights ? highlights.trim() : '',
      department: categoryDoc.department,
      category: categoryDoc.category,
      subCategory: categoryDoc.subCategory,
      categoryId: categoryDoc._id,
      regularPrice: regPrice,
      salePrice: sPrice,
      variants: builtVariants,
      isFeatured: anyFeatured,
      isListed: anyListed
    });

    const successMsg = saveAsDraft
      ? PRODUCT_MESSAGES.draftSaved(newProduct.name)
      : PRODUCT_MESSAGES.productPublished(newProduct.name, builtVariants.length);

    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.CREATED).json({
        success: true,
        message: successMsg,
        redirect: saveAsDraft ? '/admin/products/add' : '/admin/products'
      });
    }

    req.session.successMessage = successMsg;
    return res.redirect(saveAsDraft ? '/admin/products/add' : '/admin/products');
  } catch (error) {
    removeFiles(allFiles);
    console.error('Post Add Product Error:', error);
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.SAVE_FAILED });
    }
    req.session.errorMessage = PRODUCT_ERRORS.SAVE_FAILED;
    return res.redirect('/admin/products/add');
  }
};

// PATCH /admin/products/:id/publish-draft
export const publishDraftProduct = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_DRAFT_ID });
    }

    const product = await Product.findById(id);
    if (!product || product.isDeleted) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.DRAFT_NOT_FOUND });
    }

    const activeVariants = (product.variants || []).filter((v) => !v.isDeleted);
    if (activeVariants.length === 0) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.PUBLISH_EMPTY_DRAFT });
    }

    product.variants.forEach((v) => {
      if (!v.isDeleted) {
        v.isDraft = false;
        v.isListed = true;
      }
    });
    product.isListed = true;
    await product.save();

    return res.status(HTTP_STATUS.OK).json({ success: true });
  } catch (error) {
    console.error('Publish Draft Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.PUBLISH_DRAFT_FAILED });
  }
};

// GET /admin/products/:id
export const getAdminProductDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const product = mongoose.Types.ObjectId.isValid(id)
      ? await Product.findOne({ _id: id, isDeleted: false }).lean()
      : null;
    if (!product) {
      req.session.errorMessage = PRODUCT_ERRORS.NOT_FOUND;
      return res.redirect('/admin/products');
    }

    const [orders, reviews, ratingMap] = await Promise.all([
      Order.find({ 'items.productId': product._id }).sort({ createdAt: -1 }).lean(),
      Review.find({ productId: product._id })
        .sort({ createdAt: -1 })
        .populate('userId', 'name email')
        .lean(),
      getRatingMap({ productId: product._id })
    ]);

    // Units sold per colorway and size, from orders that were paid
    const sales = { units: 0, amount: 0, returned: 0, orders: 0 };
    const soldBySize = {};
    orders.filter(isSaleOrder).forEach((order) => {
      const items = order.items.filter((i) => String(i.productId) === String(product._id));
      sales.orders += 1;
      items.forEach((item) => {
        const itemSales = getItemSales(order, item);
        const key = `${item.variantId}|${item.size}`;
        sales.units += itemSales.units;
        sales.amount += itemSales.sales;
        if (item.itemStatus === 'RETURNED') sales.returned += item.quantity;
        soldBySize[key] = (soldBySize[key] || 0) + itemSales.units;
      });
    });

    const variants = product.variants
      .filter((v) => !v.isDeleted)
      .map((v) => ({
        ...v,
        sizes: v.sizes.map((size) => ({ ...size, sold: soldBySize[`${v._id}|${size.size}`] || 0 }))
      }));

    return res.render('admin/productDetail', {
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      product: { ...product, variants },
      totalStock: getProductStock(product),
      sales,
      rating: getProductRating(ratingMap, product._id),
      reviews,
      lowStockLimit: LOW_STOCK_LIMIT,
      recentOrders: orders.slice(0, RECENT_PRODUCT_ORDERS_LIMIT)
    });
  } catch (error) {
    console.error('Admin Product Detail Error:', error);
    req.session.errorMessage = COMMON_ERRORS.SERVER_ERROR;
    return res.redirect('/admin/products');
  }
};

// GET /admin/products
export const getProductsList = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const statusFilter = ['all', 'published', 'unpublished'].includes(req.query.status)
      ? req.query.status
      : 'all';
    const departmentFilter = req.query.department ? req.query.department.trim() : 'all';
    const categoryFilter = req.query.category ? req.query.category.trim() : 'all';
    const subCategoryFilter = req.query.subCategory ? req.query.subCategory.trim() : 'all';
    const sort = req.query.sort === 'oldest' ? 'oldest' : 'newest';
    const openVariantFor = req.query.openVariantFor || '';
    const expandAll = req.query.expandAll === 'true';
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 6);

    const filter = { isDeleted: false };

    if (departmentFilter !== 'all') filter.department = departmentFilter;
    if (categoryFilter !== 'all') filter.category = categoryFilter;
    if (subCategoryFilter !== 'all') filter.subCategory = subCategoryFilter;

    if (statusFilter === 'published') {
      filter.isListed = true;
    } else if (statusFilter === 'unpublished') {
      filter.isListed = false;
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { sku: { $regex: escaped, $options: 'i' } },
        { department: { $regex: escaped, $options: 'i' } },
        { category: { $regex: escaped, $options: 'i' } },
        { subCategory: { $regex: escaped, $options: 'i' } }
      ];
    }

    const sortOption = sort === 'oldest' ? { createdAt: 1 } : { createdAt: -1 };

    const baseScopeFilter = { isDeleted: false };
    if (departmentFilter !== 'all') baseScopeFilter.department = departmentFilter;

    const [allMatching, totalAllCount, publishedCount, unpublishedCount, activeCategories] =
      await Promise.all([
        Product.find(filter).sort(sortOption),
        Product.countDocuments(baseScopeFilter),
        Product.countDocuments({ ...baseScopeFilter, isListed: true }),
        Product.countDocuments({ ...baseScopeFilter, isListed: false }),
        Category.find({ isDeleted: false, isListed: true }).sort({ department: 1, category: 1, subCategory: 1 })
      ]);

    const processedProducts = allMatching.map((p) => {
      const doc = p.toObject();
      doc.variants = (doc.variants || []).filter((v) => !v.isDeleted);
      return doc;
    });

    const filteredCount = processedProducts.length;
    const totalPages = Math.max(1, Math.ceil(filteredCount / limit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;
    const paginatedProducts = processedProducts.slice(skip, skip + limit);

    const dbTaxonomy = buildTaxonomy(activeCategories);

    return res.render('admin/productsList', {
      products: paginatedProducts,
      search,
      statusFilter,
      departmentFilter,
      categoryFilter,
      subCategoryFilter,
      sort,
      openVariantFor,
      expandAll,
      currentPage,
      totalPages,
      filteredCount,
      skip,
      limit,
      totalAllCount,
      publishedCount,
      unpublishedCount,
      dbTaxonomy,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Products List Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).send(PRODUCT_ERRORS.LOAD_LIST_FAILED);
  }
};

// POST /admin/products/:id/variants/add
export const postAddVariant = async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const { id } = req.params;

  const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
    removeFiles(files);
    if (wantsJson(req)) {
      return res.status(status).json({ success: false, message: msg });
    }
    req.session.errorMessage = msg;
    return res.redirect(`/admin/products?openVariantFor=${id}`);
  };

  try {
    const {
      colorName,
      colorHex,
      regularPrice,
      salePrice,
      thumbnailIndex,
      actionType,
      isFeatured,
      sizes,
      stocks
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) return fail(PRODUCT_ERRORS.INVALID_PRODUCT_ID);
    const product = await Product.findById(id);
    if (!product || product.isDeleted) return fail(PRODUCT_ERRORS.NOT_FOUND, HTTP_STATUS.NOT_FOUND);

    const cleanColor = colorName ? colorName.trim() : '';
    if (!cleanColor) return fail(PRODUCT_ERRORS.SELECT_COLOR_NAME);

    if (hasDuplicateVariantName(product.variants, cleanColor)) {
      return fail(PRODUCT_ERRORS.duplicateVariantExists(cleanColor));
    }

    if (files.length < 3 || files.length > 6) {
      return fail(PRODUCT_ERRORS.INVALID_VARIANT_PHOTO_COUNT);
    }

    const regPrice = parseFloat(regularPrice);
    if (isNaN(regPrice) || regPrice <= 0) {
      return fail(PRODUCT_ERRORS.INVALID_VARIANT_REG_PRICE);
    }

    const sPrice = salePrice !== undefined && salePrice !== '' ? parseFloat(salePrice) : regPrice;
    if (isNaN(sPrice) || sPrice < 0 || sPrice > regPrice) {
      return fail(PRODUCT_ERRORS.INVALID_VARIANT_SALE_PRICE);
    }

    const sizeArr = Array.isArray(sizes) ? sizes : sizes ? [sizes] : [];
    const stockArr = Array.isArray(stocks) ? stocks : stocks ? [stocks] : [];
    const colorCode = cleanColor.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';

    const sizeEntries = [];
    for (let idx = 0; idx < sizeArr.length; idx++) {
      const cleanSz = (sizeArr[idx] || '').trim().toUpperCase();
      const qty = parseInt(stockArr[idx], 10);
      if (cleanSz) {
        if (isNaN(qty) || qty < 0) {
          return fail(PRODUCT_ERRORS.invalidSizeStock(cleanSz));
        }
        sizeEntries.push({
          size: cleanSz,
          sku: `${product.sku}-${colorCode}-${cleanSz.replace(/\s+/g, '')}`,
          stock: qty
        });
      }
    }

    if (sizeEntries.length === 0) return fail(PRODUCT_ERRORS.NO_SIZES_SELECTED);

    const processedImages = await processUploadedImages(files, thumbnailIndex);
    const saveAsDraft = actionType === 'draft';
    const featureProduct = isFeatured === 'on' || isFeatured === 'true' || isFeatured === true;

    product.variants.push({
      colorName: cleanColor,
      colorHex: colorHex || '#2E3132',
      regularPrice: regPrice,
      salePrice: sPrice,
      images: processedImages,
      sizes: sizeEntries,
      isFeatured: featureProduct,
      isDraft: saveAsDraft,
      isListed: !saveAsDraft
    });

    if (featureProduct) product.isFeatured = true;
    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);

    await product.save();

    const successMsg = saveAsDraft
      ? PRODUCT_MESSAGES.variantDraftSaved(cleanColor)
      : PRODUCT_MESSAGES.variantPublished(cleanColor, product.name);

    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.CREATED).json({ success: true, message: successMsg });
    }

    req.session.successMessage = successMsg;
    return res.redirect('/admin/products');
  } catch (error) {
    removeFiles(files);
    console.error('Add Variant Error:', error);
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.ADD_VARIANT_FAILED });
    }
    req.session.errorMessage = PRODUCT_ERRORS.ADD_VARIANT_FAILED;
    return res.redirect('/admin/products');
  }
};

// POST /admin/products/:id/variants/edit/:variantId
export const postEditVariant = async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const { id, variantId } = req.params;

  const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
    removeFiles(files);
    if (wantsJson(req)) {
      return res.status(status).json({ success: false, message: msg });
    }
    req.session.errorMessage = msg;
    return res.redirect('/admin/products');
  };

  try {
    const {
      colorName,
      colorHex,
      regularPrice,
      salePrice,
      thumbnailIndex,
      thumbnailTarget,
      actionType,
      isFeatured,
      sizes,
      stocks,
      keepImageUrls
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(variantId)) {
      return fail(PRODUCT_ERRORS.INVALID_PRODUCT_OR_VARIANT_ID);
    }

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);
    if (!product || !variant || variant.isDeleted) {
      return fail(PRODUCT_ERRORS.VARIANT_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    const cleanColor = colorName ? colorName.trim() : '';
    if (!cleanColor) {
      return fail(PRODUCT_ERRORS.COLOR_NAME_REQUIRED);
    }

    if (hasDuplicateVariantName(product.variants, cleanColor, variantId)) {
      return fail(PRODUCT_ERRORS.duplicateVariantExists(cleanColor));
    }

    const regPrice = parseFloat(regularPrice);
    if (isNaN(regPrice) || regPrice <= 0) {
      return fail(PRODUCT_ERRORS.INVALID_VARIANT_REG_PRICE);
    }

    const sPrice = salePrice !== undefined && salePrice !== '' ? parseFloat(salePrice) : regPrice;
    if (isNaN(sPrice) || sPrice < 0 || sPrice > regPrice) {
      return fail(PRODUCT_ERRORS.INVALID_VARIANT_SALE_PRICE);
    }

    const keptUrls = Array.isArray(keepImageUrls)
      ? keepImageUrls
      : keepImageUrls
      ? [keepImageUrls]
      : [];

    const retainedImages = variant.images
      .filter((img) => keptUrls.includes(img.url))
      .map((img) => ({ url: img.url, isThumbnail: false }));

    const newlyUploaded = files.length > 0 ? await processUploadedImages(files, 0) : [];
    const combinedImages = [...retainedImages, ...newlyUploaded];

    if (combinedImages.length < 3 || combinedImages.length > 6) {
      return fail(PRODUCT_ERRORS.INVALID_EDIT_PHOTO_COUNT);
    }

    const targetThumbIdx = Math.max(
      0,
      Math.min(combinedImages.length - 1, parseInt(thumbnailTarget ?? thumbnailIndex, 10) || 0)
    );
    combinedImages.forEach((img, idx) => {
      img.isThumbnail = idx === targetThumbIdx;
    });
    variant.images = combinedImages;

    const sizeArr = Array.isArray(sizes) ? sizes : sizes ? [sizes] : [];
    const stockArr = Array.isArray(stocks) ? stocks : stocks ? [stocks] : [];
    const colorCode = cleanColor.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';

    const updatedSizes = [];
    for (let idx = 0; idx < sizeArr.length; idx++) {
      const cleanSz = (sizeArr[idx] || '').trim().toUpperCase();
      const qty = parseInt(stockArr[idx], 10);
      if (cleanSz) {
        if (isNaN(qty) || qty < 0) {
          return fail(PRODUCT_ERRORS.invalidSizeStock(cleanSz));
        }
        updatedSizes.push({
          size: cleanSz,
          sku: `${product.sku}-${colorCode}-${cleanSz.replace(/\s+/g, '')}`,
          stock: qty
        });
      }
    }

    if (updatedSizes.length === 0) {
      return fail(PRODUCT_ERRORS.NO_SIZES_EDIT);
    }
    variant.sizes = updatedSizes;

    const saveAsDraft = actionType === 'draft';
    variant.colorName = cleanColor;
    variant.colorHex = colorHex || variant.colorHex;
    variant.regularPrice = regPrice;
    variant.salePrice = sPrice;
    variant.isFeatured = isFeatured === 'on' || isFeatured === 'true' || isFeatured === true;
    variant.isDraft = saveAsDraft;
    variant.isListed = !saveAsDraft;

    product.isFeatured = product.variants.some((v) => !v.isDeleted && v.isFeatured);
    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);

    await product.save();

    const successMsg = PRODUCT_MESSAGES.variantUpdated(variant.colorName);
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.OK).json({ success: true, message: successMsg });
    }

    req.session.successMessage = successMsg;
    return res.redirect('/admin/products');
  } catch (error) {
    removeFiles(files);
    console.error('Edit Variant Error:', error);
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.EDIT_VARIANT_FAILED });
    }
    req.session.errorMessage = PRODUCT_ERRORS.EDIT_VARIANT_FAILED;
    return res.redirect('/admin/products');
  }
};

// PATCH /admin/products/:id/variants/:variantId/stock
export const quickUpdateVariantStock = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const { sizeId, stock } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(variantId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_PRODUCT_OR_VARIANT_ID });
    }

    const parsedStock = parseInt(stock, 10);
    if (isNaN(parsedStock) || parsedStock < 0) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_STOCK_VALUE });
    }

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);
    const sizeObj = variant?.sizes.id(sizeId);

    if (!sizeObj) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.SIZE_NOT_FOUND });

    sizeObj.stock = parsedStock;
    await product.save();

    return res.status(HTTP_STATUS.OK).json({ success: true, stock: parsedStock });
  } catch (error) {
    console.error('Quick Stock Update Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.STOCK_UPDATE_FAILED });
  }
};

// PATCH /admin/products/:id/variants/:variantId/toggle-status
export const toggleVariantStatus = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(variantId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_PRODUCT_OR_VARIANT_ID });
    }

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);

    if (!variant || variant.isDeleted) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.VARIANT_NOT_FOUND });

    variant.isListed = !variant.isListed;
    if (variant.isListed) variant.isDraft = false;

    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);
    await product.save();

    return res.status(HTTP_STATUS.OK).json({ success: true, isListed: variant.isListed });
  } catch (error) {
    console.error('Toggle Variant Status Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.VARIANT_STATUS_FAILED });
  }
};

// DELETE /admin/products/:id/variants/:variantId
export const softDeleteVariant = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(variantId)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_PRODUCT_OR_VARIANT_ID });
    }

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);

    if (!variant) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.VARIANT_NOT_FOUND });

    variant.isDeleted = true;
    variant.isListed = false;
    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);
    await product.save();

    return res.status(HTTP_STATUS.OK).json({ success: true });
  } catch (error) {
    console.error('Soft Delete Variant Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.DELETE_VARIANT_FAILED });
  }
};

// POST /admin/products/edit/:id
export const postEditProduct = async (req, res) => {
  const { id } = req.params;

  const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
    if (wantsJson(req)) {
      return res.status(status).json({ success: false, message: msg });
    }
    req.session.errorMessage = msg;
    return res.redirect('/admin/products');
  };

  try {
    const { name, department, category, subCategory, regularPrice, salePrice, description, highlights } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return fail(PRODUCT_ERRORS.INVALID_PRODUCT_ID);
    }

    const regPrice = parseFloat(regularPrice);
    const sPrice = salePrice !== undefined && salePrice !== '' ? parseFloat(salePrice) : regPrice;

    if (!name || name.trim().length < 2 || name.trim().length > 80) {
      return fail(PRODUCT_ERRORS.INVALID_NAME_RANGE);
    }
    if (!description || description.trim().length < 10) {
      return fail(PRODUCT_ERRORS.INVALID_DESCRIPTION);
    }
    if (!department?.trim() || !category?.trim() || !subCategory?.trim() || subCategory.trim().length < 2) {
      return fail(PRODUCT_ERRORS.MISSING_TAXONOMY);
    }
    if (isNaN(regPrice) || regPrice <= 0) {
      return fail(PRODUCT_ERRORS.INVALID_REG_PRICE);
    }
    if (isNaN(sPrice) || sPrice < 0 || sPrice > regPrice) {
      return fail(PRODUCT_ERRORS.INVALID_SALE_PRICE);
    }

    const product = await Product.findOne({ _id: id, isDeleted: false });
    if (!product) {
      return fail(PRODUCT_ERRORS.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    // An unchanged category is always allowed, a new one must be an active saved one
    const isSameCategory =
      product.department === department.trim() &&
      product.category === category.trim() &&
      product.subCategory === subCategory.trim();
    const categoryDoc = await findSubCategory(department, category, subCategory);
    if (!categoryDoc && !isSameCategory) {
      return fail(PRODUCT_ERRORS.UNKNOWN_SUBCATEGORY);
    }
    const { department: newDept, category: newCat, subCategory: newSub } = categoryDoc || product;

    const updated = await Product.findOneAndUpdate(
      { _id: id, isDeleted: false },
      {
        name: name.trim(),
        department: newDept,
        category: newCat,
        subCategory: newSub,
        categoryId: categoryDoc ? categoryDoc._id : product.categoryId,
        regularPrice: regPrice,
        salePrice: sPrice,
        description: description.trim(),
        highlights: highlights ? highlights.trim() : ''
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return fail(PRODUCT_ERRORS.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.OK).json({ success: true, message: PRODUCT_MESSAGES.PRODUCT_UPDATED });
    }

    req.session.successMessage = PRODUCT_MESSAGES.PRODUCT_UPDATED;
    return res.redirect('/admin/products');
  } catch (error) {
    console.error('Edit Product Error:', error);
    return fail(PRODUCT_ERRORS.EDIT_PRODUCT_FAILED, HTTP_STATUS.SERVER_ERROR);
  }
};

// PATCH /admin/products/:id/toggle-status
export const toggleProductStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_PRODUCT_ID });
    }

    const product = await Product.findById(id);
    if (!product || product.isDeleted) return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.NOT_FOUND });

    const activeVariants = product.variants.filter((v) => !v.isDeleted && !v.isDraft);
    if (!product.isListed && activeVariants.length === 0) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: PRODUCT_ERRORS.PUBLISH_EMPTY_PRODUCT
      });
    }

    product.isListed = !product.isListed;
    await product.save();

    return res.status(HTTP_STATUS.OK).json({ success: true, isListed: product.isListed });
  } catch (error) {
    console.error('Toggle Product Status Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.PRODUCT_STATUS_FAILED });
  }
};

// DELETE /admin/products/:id
export const softDeleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: PRODUCT_ERRORS.INVALID_PRODUCT_ID });
    }

    const updated = await Product.findOneAndUpdate(
      { _id: id, isDeleted: false },
      { isDeleted: true, isListed: false }
    );
    if (!updated) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: PRODUCT_ERRORS.NOT_FOUND });
    }

    return res.status(HTTP_STATUS.OK).json({ success: true });
  } catch (error) {
    console.error('Soft Delete Product Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: PRODUCT_ERRORS.DELETE_PRODUCT_FAILED });
  }
};