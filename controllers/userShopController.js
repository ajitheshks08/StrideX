import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

// GET /shop (Customer Product Catalog with Search, Filters, Sort & Backend Pagination)
export const getShopPage = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const department = req.query.department ? req.query.department.trim() : '';
    const category = req.query.category ? req.query.category.trim() : '';
    const subCategory = req.query.subCategory ? req.query.subCategory.trim() : '';
    const priceRange = req.query.priceRange ? req.query.priceRange.trim() : '';
    const color = req.query.color ? req.query.color.trim() : '';
    const size = req.query.size ? req.query.size.trim() : '';
    const sort = req.query.sort ? req.query.sort.trim() : 'newest';

    const limit = Math.max(1, parseInt(req.query.limit, 10) || 12);
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);

    const userId = req.session?.user?._id || req.session?.user?.id;

    const [allPublishedRaw, activeCategories, userDoc] = await Promise.all([
      Product.find({ isDeleted: false, isListed: true }).sort({ createdAt: -1 }),
      Category.find({ isDeleted: false, isListed: true }).sort({ department: 1, category: 1, subCategory: 1 }),
      userId ? User.findById(userId).select('wishlist').lean() : null
    ]);

    const wishlistIds = (userDoc?.wishlist || []).map((id) => id.toString());

    const activeCatSet = new Set(
      activeCategories.map(
        (c) =>
          `${(c.department || '').trim().toLowerCase()}|${(c.category || '').trim().toLowerCase()}|${(c.subCategory || '').trim().toLowerCase()}`
      )
    );

    const allValidStorefrontProducts = allPublishedRaw
      .map(formatStorefrontProduct)
      .filter((p) => {
        if (!p) return false;
        const key = `${(p.department || '').trim().toLowerCase()}|${(p.category || '').trim().toLowerCase()}|${(p.subCategory || '').trim().toLowerCase()}`;
        return activeCatSet.size === 0 || activeCatSet.has(key);
      });

    // Department counts across all valid products & active categories
    const deptCounts = {};
    const canonicalDeptMap = {};
    ['Men', 'Women', 'Unisex', 'Kids'].forEach((d) => {
      deptCounts[d] = 0;
      canonicalDeptMap[d.toLowerCase()] = d;
    });

    activeCategories.forEach((c) => {
      const rawDept = (c.department || '').trim();
      if (!rawDept) return;
      const lower = rawDept.toLowerCase();
      if (!canonicalDeptMap[lower]) {
        canonicalDeptMap[lower] = rawDept;
        deptCounts[rawDept] = 0;
      }
    });

    allValidStorefrontProducts.forEach((p) => {
      const pDeptLower = (p.department || '').trim().toLowerCase();
      const canonicalDept = canonicalDeptMap[pDeptLower] || (p.department || '').trim();
      if (canonicalDept) {
        deptCounts[canonicalDept] = (deptCounts[canonicalDept] || 0) + 1;
      }
    });

    const deptScopedProducts = department
      ? allValidStorefrontProducts.filter(
          (p) => (p.department || '').trim().toLowerCase() === department.toLowerCase()
        )
      : allValidStorefrontProducts;

    const deptScopedCategories = department
      ? activeCategories.filter(
          (c) => (c.department || '').trim().toLowerCase() === department.toLowerCase()
        )
      : activeCategories;

    const subCatCounts = {};
    const priceCounts = { 'under-1499': 0, '1500-2999': 0, '3000-4999': 0, '5000-above': 0 };
    const colorMap = new Map();
    const sizeSet = new Set();

    deptScopedProducts.forEach((p) => {
      const subKey = `${p.category}|${p.subCategory}`;
      subCatCounts[subKey] = (subCatCounts[subKey] || 0) + 1;

      const price = p.displaySalePrice;
      if (price < 1500) priceCounts['under-1499'] += 1;
      else if (price <= 2999) priceCounts['1500-2999'] += 1;
      else if (price <= 4999) priceCounts['3000-4999'] += 1;
      else priceCounts['5000-above'] += 1;

      (p.liveVariants || []).forEach((v) => {
        if (v.colorName && v.colorName.trim()) {
          const cName = v.colorName.trim();
          const cKey = cName.toLowerCase();
          if (!colorMap.has(cKey)) {
            colorMap.set(cKey, { name: cName, hex: v.colorHex || '#111827' });
          }
        }
        (v.sizes || []).forEach((s) => {
          if (s.size && s.size.trim() && (s.stock || 0) > 0) {
            sizeSet.add(s.size.trim());
          }
        });
      });
    });

    const availableColors = Array.from(colorMap.values());
    const availableSizes = Array.from(sizeSet).sort((a, b) => {
      const numA = parseFloat(String(a).replace(/[^0-9.]/g, ''));
      const numB = parseFloat(String(b).replace(/[^0-9.]/g, ''));
      if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
      return String(a).localeCompare(String(b));
    });

    const categoryTree = {};
    deptScopedCategories.forEach((c) => {
      if (!c.category) return;
      if (!categoryTree[c.category]) categoryTree[c.category] = [];
      if (
        c.subCategory &&
        c.subCategory.toLowerCase() !== 'general' &&
        !categoryTree[c.category].includes(c.subCategory)
      ) {
        categoryTree[c.category].push(c.subCategory);
      }
    });

    let filtered = deptScopedProducts.filter((p) => {
      if (category && (p.category || '').trim().toLowerCase() !== category.toLowerCase()) return false;
      if (subCategory && (p.subCategory || '').trim().toLowerCase() !== subCategory.toLowerCase()) return false;

      if (color) {
        const qColor = color.toLowerCase();
        const matchesColor = (p.liveVariants || []).some((v) =>
          (v.colorName || '').toLowerCase().includes(qColor)
        );
        if (!matchesColor) return false;
      }

      if (size) {
        const qSize = size.toLowerCase();
        const matchesSize = (p.liveVariants || []).some((v) =>
          (v.sizes || []).some((s) => (s.size || '').toLowerCase() === qSize && (s.stock || 0) > 0)
        );
        if (!matchesSize) return false;
      }

      if (priceRange) {
        const price = p.displaySalePrice;
        if (priceRange === 'under-1499' && price >= 1500) return false;
        if (priceRange === '1500-2999' && (price < 1500 || price > 2999)) return false;
        if (priceRange === '3000-4999' && (price < 3000 || price > 4999)) return false;
        if (priceRange === '5000-above' && price < 5000) return false;
      }

      if (search) {
        const q = search.toLowerCase();
        const matchName = (p.name || '').toLowerCase().includes(q);
        const matchCat = (p.category || '').toLowerCase().includes(q);
        const matchSub = (p.subCategory || '').toLowerCase().includes(q);
        const matchDept = (p.department || '').toLowerCase().includes(q);
        if (!matchName && !matchCat && !matchSub && !matchDept) return false;
      }

      return true;
    });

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
    const totalPages = Math.max(1, Math.ceil(totalMatchingCount / limit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;
    const displayedProducts = filtered.slice(skip, skip + limit);

    const inlineNotice = req.session.shopNotice || '';
    delete req.session.shopNotice;

    res.render('user/shop', {
      products: displayedProducts,
      totalMatchingCount,
      currentPage,
      totalPages,
      skip,
      limit,
      search,
      department,
      category,
      subCategory,
      priceRange,
      color,
      size,
      sort,
      deptCounts,
      categoryTree,
      subCatCounts,
      priceCounts,
      availableColors,
      availableSizes,
      wishlistIds,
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

    const activeCategories = await Category.find({ isDeleted: false, isListed: true }).lean();
    const activeCatSet = new Set(
      activeCategories.map(
        (c) =>
          `${(c.department || '').trim().toLowerCase()}|${(c.category || '').trim().toLowerCase()}|${(c.subCategory || '').trim().toLowerCase()}`
      )
    );

    const currentCatKey = `${(product.department || '').trim().toLowerCase()}|${(product.category || '').trim().toLowerCase()}|${(product.subCategory || '').trim().toLowerCase()}`;
    if (!activeCatSet.has(currentCatKey)) {
      req.session.shopNotice = 'This product category is currently unavailable.';
      return res.redirect('/shop');
    }

    let isWishlisted = false;
    const userId = req.session?.user?._id || req.session?.user?.id;
    if (userId) {
      const userDoc = await User.findById(userId).select('wishlist').lean();
      isWishlisted = (userDoc?.wishlist || []).some((wid) => wid.toString() === product._id.toString());
    }

    // Fetch products strictly in the same category first (case-insensitive)
    const sameCategoryRaw = await Product.find({
      _id: { $ne: product._id },
      isDeleted: false,
      isListed: true,
      category: { $regex: `^${escapeRegex((product.category || '').trim())}$`, $options: 'i' }
    })
      .sort({ createdAt: -1 })
      .limit(12);

    const isActiveStorefrontItem = (p) => {
      if (!p) return false;
      const key = `${(p.department || '').trim().toLowerCase()}|${(p.category || '').trim().toLowerCase()}|${(p.subCategory || '').trim().toLowerCase()}`;
      return activeCatSet.has(key);
    };

    const sameCatFormatted = sameCategoryRaw
      .map(formatStorefrontProduct)
      .filter(isActiveStorefrontItem);

    // Prioritize same department + same category first, then other departments in the same category
    const sameDeptAndCat = sameCatFormatted.filter(
      (p) => (p.department || '').trim().toLowerCase() === (product.department || '').trim().toLowerCase()
    );
    const otherDeptSameCat = sameCatFormatted.filter(
      (p) => (p.department || '').trim().toLowerCase() !== (product.department || '').trim().toLowerCase()
    );

    const similarProducts = [...sameDeptAndCat, ...otherDeptSameCat].slice(0, 4);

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
      isWishlisted,
      user: req.session.user || null
    });
  } catch (error) {
    console.error('Get Product Detail Error:', error);
    req.session.shopNotice = 'Unable to load product details right now.';
    res.redirect('/shop');
  }
};