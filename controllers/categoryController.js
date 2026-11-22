import fs from 'fs';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Product from '../models/Product.js';

const removeUploadedFile = (file) => {
  if (file?.path) {
    fs.unlink(file.path, () => {});
  }
};

const DEFAULT_TAXONOMY = {
  Men: ['Sports Shoes', 'Casual Shoes', 'Sandals', 'Slippers'],
  Women: ['Sports Shoes', 'Casual Shoes', 'Sandals', 'Slippers'],
  Unisex: ['Sports Shoes', 'Casual Shoes', 'Sandals', 'Slippers'],
  Kids: ['Kids Shoes', 'School Shoes']
};

// GET /admin/categories
export const getCategories = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const status = ['active', 'unlisted'].includes(req.query.status) ? req.query.status : 'all';
    const deptFilter = req.query.department ? req.query.department.trim() : '';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 6;
    const skip = (page - 1) * limit;

    const filter = { isDeleted: false };
    if (status === 'active') filter.isListed = true;
    if (status === 'unlisted') filter.isListed = false;
    if (deptFilter) filter.department = deptFilter;

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { department: { $regex: escaped, $options: 'i' } },
        { category: { $regex: escaped, $options: 'i' } },
        { subCategory: { $regex: escaped, $options: 'i' } }
      ];
    }

    const [records, filteredCount, allNonDeleted, allProducts] = await Promise.all([
      Category.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Category.countDocuments(filter),
      Category.find({ isDeleted: false }).select('department category subCategory isListed'),
      Product.find({ isDeleted: false }).select('department category')
    ]);

    const totalPages = Math.max(1, Math.ceil(filteredCount / limit));
    const totalAllCount = allNonDeleted.length;

    // Build dynamic taxonomy map + count distinct Categories per Department
    const taxonomyMap = JSON.parse(JSON.stringify(DEFAULT_TAXONOMY));
    const deptCategorySets = { Men: new Set(), Women: new Set(), Unisex: new Set(), Kids: new Set() };
    const deptBreakdown = { Men: {}, Women: {}, Unisex: {}, Kids: {} };

    allNonDeleted.forEach((item) => {
      if (!taxonomyMap[item.department]) taxonomyMap[item.department] = [];
      if (item.category && !taxonomyMap[item.department].includes(item.category)) {
        taxonomyMap[item.department].push(item.category);
      }

      if (!deptCategorySets[item.department]) deptCategorySets[item.department] = new Set();
      deptCategorySets[item.department].add(item.category);

      if (!deptBreakdown[item.department]) deptBreakdown[item.department] = {};
      if (!deptBreakdown[item.department][item.category]) deptBreakdown[item.department][item.category] = [];
      deptBreakdown[item.department][item.category].push({
        subCategory: item.subCategory,
        isListed: item.isListed
      });
    });

    const deptCategoryCounts = {
      Men: deptCategorySets.Men.size,
      Women: deptCategorySets.Women.size,
      Unisex: deptCategorySets.Unisex.size,
      Kids: deptCategorySets.Kids.size
    };

    // Count active products per Department
    const deptProductCounts = { Men: 0, Women: 0, Unisex: 0, Kids: 0 };
    allProducts.forEach((p) => {
      deptProductCounts[p.department] = (deptProductCounts[p.department] || 0) + 1;
    });

    const oldInput = req.session.oldCategoryInput || {};
    delete req.session.oldCategoryInput;

    res.render('admin/categories', {
      records,
      search,
      status,
      deptFilter,
      currentPage: page,
      totalPages,
      filteredCount,
      totalAllCount,
      taxonomyMap,
      deptCategoryCounts,
      deptProductCounts,
      deptBreakdown,
      oldInput,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Categories Error:', error);
    res.status(500).send('Failed to load categories.');
  }
};

// POST /admin/categories/add
export const postAddCategory = async (req, res) => {
  try {
    const { department, category, subCategory, description, isListed } = req.body;
    const cleanDept = department ? department.trim() : '';
    const cleanCat = category ? category.trim() : '';
    const cleanSub = subCategory ? subCategory.trim() : '';
    const cleanDesc = description ? description.trim() : '';

    const fail = (msg) => {
      removeUploadedFile(req.file);
      req.session.errorMessage = msg;
      req.session.oldCategoryInput = req.body;
      return res.redirect('/admin/categories');
    };

    if (!cleanDept || cleanDept.length < 2 || cleanDept.length > 40) {
      return fail('Please select or enter a valid Department (2–40 characters).');
    }
    if (!cleanCat || cleanCat.length < 2 || cleanCat.length > 50) {
      return fail('Please select or enter a valid Category (2–50 characters).');
    }
    if (!cleanSub || cleanSub.length < 2 || cleanSub.length > 50 || !/^[a-zA-Z0-9\s&-]+$/.test(cleanSub)) {
      return fail('Sub-Category must be 2–50 characters (letters, numbers, spaces, &, or -).');
    }

    const escapedSub = cleanSub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const duplicate = await Category.findOne({
      department: { $regex: `^${cleanDept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      category: { $regex: `^${cleanCat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      subCategory: { $regex: `^${escapedSub}$`, $options: 'i' },
      isDeleted: false
    });

    if (duplicate) {
      return fail(`"${cleanSub}" already exists under ${cleanDept} → ${cleanCat}.`);
    }

    await Category.create({
      department: cleanDept,
      category: cleanCat,
      subCategory: cleanSub,
      bannerImage: req.file ? '/images/' + req.file.filename : '/images/default-category.png',
      description: cleanDesc,
      isListed: isListed === 'on' || isListed === 'true'
    });

    req.session.successMessage = `Added "${cleanSub}" under ${cleanDept} → ${cleanCat}!`;
    res.redirect('/admin/categories');
  } catch (error) {
    removeUploadedFile(req.file);
    console.error('Add Category Error:', error);
    req.session.errorMessage = 'Failed to add category.';
    res.redirect('/admin/categories');
  }
};

// POST /admin/categories/edit/:id
export const postEditCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      removeUploadedFile(req.file);
      req.session.errorMessage = 'Invalid category ID.';
      return res.redirect('/admin/categories');
    }

    const { department, category, subCategory, description, isListed } = req.body;
    const cleanDept = department ? department.trim() : '';
    const cleanCat = category ? category.trim() : '';
    const cleanSub = subCategory ? subCategory.trim() : '';
    const cleanDesc = description ? description.trim() : '';

    if (!cleanDept || !cleanCat || cleanSub.length < 2 || cleanSub.length > 50 || !/^[a-zA-Z0-9\s&-]+$/.test(cleanSub)) {
      removeUploadedFile(req.file);
      req.session.errorMessage = 'Department, Category, and valid Sub-Category (2–50 chars) are required.';
      return res.redirect('/admin/categories');
    }

    const escapedSub = cleanSub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const duplicate = await Category.findOne({
      _id: { $ne: id },
      department: { $regex: `^${cleanDept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      category: { $regex: `^${cleanCat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
      subCategory: { $regex: `^${escapedSub}$`, $options: 'i' },
      isDeleted: false
    });

    if (duplicate) {
      removeUploadedFile(req.file);
      req.session.errorMessage = `"${cleanSub}" already exists under ${cleanDept} → ${cleanCat}.`;
      return res.redirect('/admin/categories');
    }

    const updateData = {
      department: cleanDept,
      category: cleanCat,
      subCategory: cleanSub,
      description: cleanDesc,
      isListed: isListed === 'on' || isListed === 'true'
    };

    if (req.file) {
      updateData.bannerImage = '/images/' + req.file.filename;
    }

    await Category.findByIdAndUpdate(id, updateData);

    req.session.successMessage = 'Updated successfully!';
    res.redirect('/admin/categories');
  } catch (error) {
    removeUploadedFile(req.file);
    console.error('Edit Category Error:', error);
    req.session.errorMessage = 'Failed to update category.';
    res.redirect('/admin/categories');
  }
};

// PATCH /admin/categories/:id/toggle-status
export const toggleCategoryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid ID.' });
    }

    const record = await Category.findById(id);
    if (!record || record.isDeleted) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    record.isListed = !record.isListed;
    await record.save();

    res.status(200).json({
      success: true,
      isListed: record.isListed,
      message: `${record.subCategory} is now ${record.isListed ? 'Active' : 'Unlisted'}.`
    });
  } catch (error) {
    console.error('Toggle Category Status Error:', error);
    res.status(500).json({ success: false, message: 'Failed to update status.' });
  }
};

// DELETE /admin/categories/:id
export const softDeleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid ID.' });
    }

    await Category.findByIdAndUpdate(id, {
      isDeleted: true,
      isListed: false
    });

    res.status(200).json({ success: true, message: 'Deleted successfully.' });
  } catch (error) {
    console.error('Soft Delete Category Error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete.' });
  }
};