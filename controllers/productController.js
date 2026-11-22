import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';

const removeFiles = (files = []) => {
  files.forEach((f) => {
    if (f?.path) fs.unlink(f.path, () => {});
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

// STAGE 1: GET /admin/products/add (Strictly connected to created Categories)
export const getAddProduct = async (req, res) => {
  try {
    const activeCategories = await Category.find({ isDeleted: false, isListed: true }).sort({
      department: 1,
      category: 1,
      subCategory: 1
    });

    // Build Department -> Category -> SubCategory tree strictly from created DB records
    const dbTaxonomy = {};
    activeCategories.forEach((item) => {
      if (!dbTaxonomy[item.department]) dbTaxonomy[item.department] = {};
      if (!dbTaxonomy[item.department][item.category]) dbTaxonomy[item.department][item.category] = [];
      if (!dbTaxonomy[item.department][item.category].includes(item.subCategory)) {
        dbTaxonomy[item.department][item.category].push(item.subCategory);
      }
    });

    const oldInput = req.session.oldProductInput || {};
    delete req.session.oldProductInput;

    res.render('admin/addProduct', {
      dbTaxonomy,
      hasCategories: activeCategories.length > 0,
      oldInput,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Add Product Error:', error);
    res.status(500).send('Failed to load Add Product page.');
  }
};

// STAGE 1: POST /admin/products/add
export const postAddProduct = async (req, res) => {
  try {
    const {
      name,
      description,
      highlights,
      department,
      category,
      subCategory,
      regularPrice,
      salePrice
    } = req.body;

    const fail = (msg) => {
      req.session.errorMessage = msg;
      req.session.oldProductInput = req.body;
      return res.redirect('/admin/products/add');
    };

    if (!name || name.trim().length < 2 || name.trim().length > 80) {
      return fail('Product name is required (2–80 characters).');
    }
    if (!description || description.trim().length < 10) {
      return fail('Product description must be at least 10 characters.');
    }
    if (!department || !category || !subCategory) {
      return fail('Please create and select a valid Department, Category, and Sub-Category first.');
    }

    const matchedCategoryDoc = await Category.findOne({
      department: department.trim(),
      category: category.trim(),
      subCategory: subCategory.trim(),
      isDeleted: false,
      isListed: true
    });

    if (!matchedCategoryDoc) {
      return fail('Selected Department / Category / Sub-Category does not exist or is unlisted.');
    }

    const regPrice = parseFloat(regularPrice);
    const sPrice = salePrice ? parseFloat(salePrice) : regPrice;

    if (isNaN(regPrice) || regPrice <= 0) {
      return fail('Regular price must be greater than 0.');
    }
    if (isNaN(sPrice) || sPrice < 0 || sPrice > regPrice) {
      return fail('Sale price must be between 0 and Regular price.');
    }

    const catCode = category.slice(0, 3).toUpperCase();
    const randCode = String(Math.floor(10 + Math.random() * 89));
    const baseSku = `STX-${catCode}-${randCode}`;

    const newProduct = await Product.create({
      name: name.trim(),
      sku: baseSku,
      description: description.trim(),
      highlights: highlights ? highlights.trim() : '',
      department: department.trim(),
      category: category.trim(),
      subCategory: subCategory.trim(),
      categoryId: matchedCategoryDoc._id,
      regularPrice: regPrice,
      salePrice: sPrice,
      isListed: false
    });

    req.session.successMessage = `Base product "${newProduct.name}" saved! Now add colorway variants & photos below.`;
    res.redirect(`/admin/products?openVariantFor=${newProduct._id}`);
  } catch (error) {
    console.error('Post Add Product Error:', error);
    req.session.errorMessage = 'Failed to save product.';
    res.redirect('/admin/products/add');
  }
};

// STAGE 2: GET /admin/products (With Department, Category, Sub-Category, Published, Unpublished & Drafts filters)
export const getProductsList = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const statusFilter = ['all', 'published', 'unpublished', 'drafts', 'low-stock'].includes(req.query.status)
      ? req.query.status
      : 'all';
    const departmentFilter = req.query.department ? req.query.department.trim() : 'all';
    const categoryFilter = req.query.category ? req.query.category.trim() : 'all';
    const subCategoryFilter = req.query.subCategory ? req.query.subCategory.trim() : 'all';
    const sort = req.query.sort === 'oldest' ? 'oldest' : 'newest';
    const openVariantFor = req.query.openVariantFor || '';
    const expandAll = req.query.expandAll === 'true';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 6;
    const skip = (page - 1) * limit;

    const filter = { isDeleted: false };

    if (departmentFilter !== 'all') filter.department = departmentFilter;
    if (categoryFilter !== 'all') filter.category = categoryFilter;
    if (subCategoryFilter !== 'all') filter.subCategory = subCategoryFilter;

    if (statusFilter === 'published') {
      filter.isListed = true;
    } else if (statusFilter === 'unpublished') {
      filter.isListed = false;
    } else if (statusFilter === 'drafts') {
      filter.isListed = false;
      filter['variants.0'] = { $exists: false };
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

    const [allMatching, totalAllCount, publishedCount, unpublishedCount, draftsCount, activeCategories] =
      await Promise.all([
        Product.find(filter).sort(sortOption),
        Product.countDocuments(baseScopeFilter),
        Product.countDocuments({ ...baseScopeFilter, isListed: true }),
        Product.countDocuments({ ...baseScopeFilter, isListed: false }),
        Product.countDocuments({ ...baseScopeFilter, isListed: false, 'variants.0': { $exists: false } }),
        Category.find({ isDeleted: false, isListed: true }).sort({ department: 1, category: 1, subCategory: 1 })
      ]);

    let processedProducts = allMatching.map((p) => {
      const doc = p.toObject();
      doc.variants = (doc.variants || []).filter((v) => !v.isDeleted);
      return doc;
    });

    if (statusFilter === 'low-stock') {
      processedProducts = processedProducts.filter((p) => {
        const totalPairs = p.variants.reduce(
          (sum, v) => sum + v.sizes.reduce((s, sz) => s + (sz.stock || 0), 0),
          0
        );
        return p.variants.length > 0 && totalPairs <= 10;
      });
    }

    const filteredCount = processedProducts.length;
    const totalPages = Math.max(1, Math.ceil(filteredCount / limit));
    const paginatedProducts = processedProducts.slice(skip, skip + limit);

    // Build DB Taxonomy for filter dropdowns & edit modals
    const dbTaxonomy = {};
    activeCategories.forEach((item) => {
      if (!dbTaxonomy[item.department]) dbTaxonomy[item.department] = {};
      if (!dbTaxonomy[item.department][item.category]) dbTaxonomy[item.department][item.category] = [];
      if (!dbTaxonomy[item.department][item.category].includes(item.subCategory)) {
        dbTaxonomy[item.department][item.category].push(item.subCategory);
      }
    });

    res.render('admin/productsList', {
      products: paginatedProducts,
      search,
      statusFilter,
      departmentFilter,
      categoryFilter,
      subCategoryFilter,
      sort,
      openVariantFor,
      expandAll,
      currentPage: page,
      totalPages,
      totalAllCount,
      publishedCount,
      unpublishedCount,
      draftsCount,
      dbTaxonomy,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Products List Error:', error);
    res.status(500).send('Failed to load Product List.');
  }
};

// POST /admin/products/:id/variants/add
export const postAddVariant = async (req, res) => {
  try {
    const { id } = req.params;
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

    const files = req.files || [];

    const fail = (msg) => {
      removeFiles(files);
      req.session.errorMessage = msg;
      return res.redirect(`/admin/products?openVariantFor=${id}`);
    };

    if (!mongoose.Types.ObjectId.isValid(id)) return fail('Invalid product ID.');
    const product = await Product.findById(id);
    if (!product || product.isDeleted) return fail('Product not found.');

    const cleanColor = colorName ? colorName.trim() : '';
    if (!cleanColor) return fail('Please select or enter a colorway name.');
    if (files.length < 3) return fail('Please upload and crop at least 3 photos for this colorway variant.');

    const regPrice = parseFloat(regularPrice) || product.regularPrice;
    const sPrice = salePrice ? parseFloat(salePrice) : regPrice;
    if (sPrice < 0 || sPrice > regPrice) return fail('Variant sale price cannot exceed regular price.');

    const sizeArr = Array.isArray(sizes) ? sizes : sizes ? [sizes] : [];
    const stockArr = Array.isArray(stocks) ? stocks : stocks ? [stocks] : [];
    const colorCode = cleanColor.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';

    const sizeEntries = [];
    sizeArr.forEach((sz, idx) => {
      const cleanSz = sz.trim().toUpperCase();
      const qty = parseInt(stockArr[idx], 10);
      if (cleanSz && !isNaN(qty) && qty >= 0) {
        sizeEntries.push({
          size: cleanSz,
          sku: `${product.sku}-${colorCode}-${cleanSz.replace(/\s+/g, '')}`,
          stock: qty
        });
      }
    });

    if (sizeEntries.length === 0) return fail('Please enable at least one UK size and enter its stock quantity.');

    const processedImages = await processUploadedImages(files, thumbnailIndex);
    const saveAsDraft = actionType === 'draft';
    const featureProduct = isFeatured === 'on' || isFeatured === 'true';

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

    req.session.successMessage = saveAsDraft
      ? `Variant "${cleanColor}" saved as Unpublished Draft.`
      : `Variant "${cleanColor}" published! ${product.name} is now live.`;
    res.redirect('/admin/products');
  } catch (error) {
    removeFiles(req.files || []);
    console.error('Add Variant Error:', error);
    req.session.errorMessage = 'Failed to add variant.';
    res.redirect('/admin/products');
  }
};

// POST /admin/products/:id/variants/edit/:variantId
export const postEditVariant = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const {
      colorName,
      colorHex,
      regularPrice,
      salePrice,
      thumbnailIndex,
      existingThumbnailIdx,
      actionType,
      isFeatured,
      sizes,
      stocks
    } = req.body;

    const files = req.files || [];

    if (!mongoose.Types.ObjectId.isValid(id)) {
      removeFiles(files);
      req.session.errorMessage = 'Invalid product ID.';
      return res.redirect('/admin/products');
    }

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);
    if (!product || !variant || variant.isDeleted) {
      removeFiles(files);
      req.session.errorMessage = 'Variant not found.';
      return res.redirect('/admin/products');
    }

    const cleanColor = colorName ? colorName.trim() : variant.colorName;
    const regPrice = parseFloat(regularPrice) || variant.regularPrice;
    const sPrice = salePrice ? parseFloat(salePrice) : regPrice;

    if (sPrice < 0 || sPrice > regPrice) {
      removeFiles(files);
      req.session.errorMessage = 'Sale price cannot exceed regular price.';
      return res.redirect('/admin/products');
    }

    if (files.length > 0) {
      if (files.length < 3) {
        removeFiles(files);
        req.session.errorMessage = 'When replacing photos, please upload at least 3 cropped images.';
        return res.redirect('/admin/products');
      }
      variant.images = await processUploadedImages(files, thumbnailIndex);
    } else if (existingThumbnailIdx !== undefined) {
      const idx = parseInt(existingThumbnailIdx, 10) || 0;
      variant.images.forEach((img, i) => {
        img.isThumbnail = i === idx;
      });
    }

    const sizeArr = Array.isArray(sizes) ? sizes : sizes ? [sizes] : [];
    const stockArr = Array.isArray(stocks) ? stocks : stocks ? [stocks] : [];
    const colorCode = cleanColor.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';

    const updatedSizes = [];
    sizeArr.forEach((sz, idx) => {
      const cleanSz = sz.trim().toUpperCase();
      const qty = parseInt(stockArr[idx], 10);
      if (cleanSz && !isNaN(qty) && qty >= 0) {
        updatedSizes.push({
          size: cleanSz,
          sku: `${product.sku}-${colorCode}-${cleanSz.replace(/\s+/g, '')}`,
          stock: qty
        });
      }
    });

    if (updatedSizes.length > 0) variant.sizes = updatedSizes;

    const saveAsDraft = actionType === 'draft';
    variant.colorName = cleanColor;
    variant.colorHex = colorHex || variant.colorHex;
    variant.regularPrice = regPrice;
    variant.salePrice = sPrice;
    variant.isFeatured = isFeatured === 'on' || isFeatured === 'true';
    variant.isDraft = saveAsDraft;
    variant.isListed = !saveAsDraft;

    product.isFeatured = product.variants.some((v) => !v.isDeleted && v.isFeatured);
    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);

    await product.save();
    req.session.successMessage = `Variant "${variant.colorName}" updated!`;
    res.redirect('/admin/products');
  } catch (error) {
    removeFiles(req.files || []);
    console.error('Edit Variant Error:', error);
    req.session.errorMessage = 'Failed to update variant.';
    res.redirect('/admin/products');
  }
};

// PATCH /admin/products/:id/variants/:variantId/stock
export const quickUpdateVariantStock = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const { sizeId, stock } = req.body;

    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);
    const sizeObj = variant?.sizes.id(sizeId);

    if (!sizeObj) return res.status(404).json({ success: false, message: 'Size entry not found.' });

    const newStock = Math.max(0, parseInt(stock, 10) || 0);
    sizeObj.stock = newStock;
    await product.save();

    res.status(200).json({ success: true, stock: newStock });
  } catch (error) {
    console.error('Quick Stock Update Error:', error);
    res.status(500).json({ success: false, message: 'Failed to update stock.' });
  }
};

// PATCH /admin/products/:id/variants/:variantId/toggle-status
export const toggleVariantStatus = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);

    if (!variant || variant.isDeleted) return res.status(404).json({ success: false, message: 'Variant not found.' });

    variant.isListed = !variant.isListed;
    if (variant.isListed) variant.isDraft = false;

    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);
    await product.save();

    res.status(200).json({ success: true, isListed: variant.isListed });
  } catch (error) {
    console.error('Toggle Variant Status Error:', error);
    res.status(500).json({ success: false, message: 'Failed to update variant status.' });
  }
};

// DELETE /admin/products/:id/variants/:variantId
export const softDeleteVariant = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const product = await Product.findById(id);
    const variant = product?.variants.id(variantId);

    if (!variant) return res.status(404).json({ success: false, message: 'Variant not found.' });

    variant.isDeleted = true;
    variant.isListed = false;
    product.isListed = product.variants.some((v) => !v.isDeleted && !v.isDraft && v.isListed);
    await product.save();

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Soft Delete Variant Error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete variant.' });
  }
};

// POST /admin/products/edit/:id
export const postEditProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, department, category, subCategory, regularPrice, salePrice, description, highlights } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      req.session.errorMessage = 'Invalid product ID.';
      return res.redirect('/admin/products');
    }

    const regPrice = parseFloat(regularPrice);
    const sPrice = parseFloat(salePrice);

    if (!name?.trim() || isNaN(regPrice) || regPrice <= 0 || isNaN(sPrice) || sPrice > regPrice) {
      req.session.errorMessage = 'Valid product name and prices (Sale <= Regular) are required.';
      return res.redirect('/admin/products');
    }

    await Product.findByIdAndUpdate(id, {
      name: name.trim(),
      department: department?.trim(),
      category: category?.trim(),
      subCategory: subCategory?.trim(),
      regularPrice: regPrice,
      salePrice: sPrice,
      description: description ? description.trim() : '',
      highlights: highlights ? highlights.trim() : ''
    });

    req.session.successMessage = 'Product details updated successfully!';
    res.redirect('/admin/products');
  } catch (error) {
    console.error('Edit Product Error:', error);
    req.session.errorMessage = 'Failed to update product.';
    res.redirect('/admin/products');
  }
};

// PATCH /admin/products/:id/toggle-status
export const toggleProductStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await Product.findById(id);
    if (!product || product.isDeleted) return res.status(404).json({ success: false, message: 'Product not found.' });

    const activeVariants = product.variants.filter((v) => !v.isDeleted && !v.isDraft);
    if (!product.isListed && activeVariants.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot publish an empty product. Add and publish at least 1 colorway variant first.'
      });
    }

    product.isListed = !product.isListed;
    await product.save();

    res.status(200).json({ success: true, isListed: product.isListed });
  } catch (error) {
    console.error('Toggle Product Status Error:', error);
    res.status(500).json({ success: false, message: 'Failed to update product status.' });
  }
};

// DELETE /admin/products/:id
export const softDeleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    await Product.findByIdAndUpdate(id, {
      isDeleted: true,
      isListed: false
    });
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Soft Delete Product Error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete product.' });
  }
};