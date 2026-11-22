import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';

// Helper: Extract live, non-deleted variants & compute effective price/thumbnail
const formatStorefrontProduct = (prodDoc) => {
  const prod = prodDoc.toObject ? prodDoc.toObject() : prodDoc;
  const liveVariants = (prod.variants || []).filter(
    (v) => !v.isDeleted && !v.isDraft && v.isListed && Array.isArray(v.images) && v.images.length > 0
  );

  if (liveVariants.length === 0) return null;

  const primaryVariant = liveVariants[0];
  const thumbObj = primaryVariant.images.find((img) => img.isThumbnail) || primaryVariant.images[0];
  const regPrice = primaryVariant.regularPrice || prod.regularPrice;
  const salePrice = primaryVariant.salePrice || prod.salePrice || regPrice;
  const discountPercent = regPrice > salePrice ? Math.round(((regPrice - salePrice) / regPrice) * 100) : 0;
  const totalStock = liveVariants.reduce(
    (sum, v) => sum + (v.sizes || []).reduce((s, sz) => s + (sz.stock || 0), 0),
    0
  );

  return {
    ...prod,
    liveVariants,
    primaryVariant,
    thumbnailUrl: thumbObj?.url || '/images/default-category.png',
    displayRegularPrice: regPrice,
    displaySalePrice: salePrice,
    discountPercent,
    totalStock
  };
};

// GET /shop (Customer Product Catalog with Search, Filters, Sort & Pagination)
export const getShopPage = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const department = req.query.department ? req.query.department.trim() : '';
    const category = req.query.category ? req.query.category.trim() : '';
    const subCategory = req.query.subCategory ? req.query.subCategory.trim() : '';
    const priceRange = req.query.priceRange ? req.query.priceRange.trim() : '';
    const sort = req.query.sort ? req.query.sort.trim() : 'newest';
    const limit = Math.max(12, parseInt(req.query.limit, 10) || 12);

    // Only fetch active, listed products & categories
    const [allPublishedRaw, activeCategories] = await Promise.all([
      Product.find({ isDeleted: false, isListed: true }).sort({ createdAt: -1 }),
      Category.find({ isDeleted: false, isListed: true }).sort({ department: 1, category: 1, subCategory: 1 })
    ]);

    // Filter out any product whose category was unlisted by Admin
    const activeCatSet = new Set(
      activeCategories.map((c) => `${c.department.toLowerCase()}|${c.category.toLowerCase()}|${c.subCategory.toLowerCase()}`)
    );

    const allValidStorefrontProducts = allPublishedRaw
      .map(formatStorefrontProduct)
      .filter((p) => {
        if (!p) return false;
        const key = `${p.department.toLowerCase()}|${p.category.toLowerCase()}|${p.subCategory.toLowerCase()}`;
        return activeCatSet.size === 0 || activeCatSet.has(key);
      });

    // Compute counts for sidebar filters
    const deptCounts = { Men: 0, Women: 0, Unisex: 0, Kids: 0 };
    const subCatCounts = {};
    const priceCounts = { 'under-1499': 0, '1500-2999': 0, '3000-4999': 0, '5000-above': 0 };

    allValidStorefrontProducts.forEach((p) => {
      deptCounts[p.department] = (deptCounts[p.department] || 0) + 1;
      const subKey = `${p.category}|${p.subCategory}`;
      subCatCounts[subKey] = (subCatCounts[subKey] || 0) + 1;

      const price = p.displaySalePrice;
      if (price < 1500) priceCounts['under-1499'] += 1;
      else if (price <= 2999) priceCounts['1500-2999'] += 1;
      else if (price <= 4999) priceCounts['3000-4999'] += 1;
      else priceCounts['5000-above'] += 1;
    });

    // Build Category -> SubCategories tree for sidebar
    const categoryTree = {};
    activeCategories.forEach((c) => {
      if (department && c.department !== department) return;
      if (!categoryTree[c.category]) categoryTree[c.category] = [];
      if (!categoryTree[c.category].includes(c.subCategory)) {
        categoryTree[c.category].push(c.subCategory);
      }
    });

    // Apply user filters
    let filtered = allValidStorefrontProducts.filter((p) => {
      if (department && p.department !== department) return false;
      if (category && p.category !== category) return false;
      if (subCategory && p.subCategory !== subCategory) return false;

      if (priceRange) {
        const price = p.displaySalePrice;
        if (priceRange === 'under-1499' && price >= 1500) return false;
        if (priceRange === '1500-2999' && (price < 1500 || price > 2999)) return false;
        if (priceRange === '3000-4999' && (price < 3000 || price > 4999)) return false;
        if (priceRange === '5000-above' && price < 5000) return false;
      }

      if (search) {
        const q = search.toLowerCase();
        const matchName = p.name.toLowerCase().includes(q);
        const matchCat = p.category.toLowerCase().includes(q);
        const matchSub = p.subCategory.toLowerCase().includes(q);
        const matchDept = p.department.toLowerCase().includes(q);
        if (!matchName && !matchCat && !matchSub && !matchDept) return false;
      }

      return true;
    });

    // Apply Sorting
    if (sort === 'price-asc') {
      filtered.sort((a, b) => a.displaySalePrice - b.displaySalePrice);
    } else if (sort === 'price-desc') {
      filtered.sort((a, b) => b.displaySalePrice - a.displaySalePrice);
    } else if (sort === 'name-asc') {
      filtered.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sort === 'name-desc') {
      filtered.sort((a, b) => b.name.localeCompare(a.name));
    } else {
      filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    const totalMatchingCount = filtered.length;
    const displayedProducts = filtered.slice(0, limit);

    const inlineNotice = req.session.shopNotice || '';
    delete req.session.shopNotice;

    res.render('user/shop', {
      products: displayedProducts,
      totalMatchingCount,
      limit,
      search,
      department,
      category,
      subCategory,
      priceRange,
      sort,
      deptCounts,
      categoryTree,
      subCatCounts,
      priceCounts,
      inlineNotice,
      user: req.session.user || null
    });
  } catch (error) {
    console.error('Get Shop Page Error:', error);
    res.status(500).send('Failed to load catalog.');
  }
};

// GET /product/:id (Customer Product Details Page)
export const getProductDetail = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      req.session.shopNotice = 'The requested footwear item could not be found.';
      return res.redirect('/shop');
    }

    const rawProduct = await Product.findOne({ _id: id, isDeleted: false, isListed: true });
    if (!rawProduct) {
      req.session.shopNotice = 'This product is currently unavailable or unlisted.';
      return res.redirect('/shop');
    }

    const product = formatStorefrontProduct(rawProduct);
    if (!product) {
      req.session.shopNotice = 'This product has no active variants available right now.';
      return res.redirect('/shop');
    }

    // Check if parent category is still active
    const parentCategory = await Category.findOne({
      department: product.department,
      category: product.category,
      subCategory: product.subCategory,
      isDeleted: false,
      isListed: true
    });

    if (!parentCategory) {
      req.session.shopNotice = 'This product category is currently unavailable.';
      return res.redirect('/shop');
    }

    // Fetch 4 Similar Products from same Category or Department
    const similarRaw = await Product.find({
      _id: { $ne: product._id },
      isDeleted: false,
      isListed: true,
      $or: [{ category: product.category }, { department: product.department }]
    })
      .sort({ createdAt: -1 })
      .limit(8);

    const similarProducts = similarRaw
      .map(formatStorefrontProduct)
      .filter(Boolean)
      .slice(0, 4);

    // Parse highlights into bullet lines
    const highlightBullets = product.highlights
      ? product.highlights
          .split(/\r?\n|,|•/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [
          'Responsive dual-density cushioning for all-day comfort',
          'Ultra-breathable engineered upper mesh',
          'Durable high-traction rubber outsole'
        ];

    res.render('user/productDetail', {
      product,
      highlightBullets,
      similarProducts,
      user: req.session.user || null
    });
  } catch (error) {
    console.error('Get Product Detail Error:', error);
    req.session.shopNotice = 'Unable to load product details right now.';
    res.redirect('/shop');
  }
};