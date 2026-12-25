import fs from 'fs';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import {
  CATEGORY_ERRORS,
  CATEGORY_MESSAGES,
  HTTP_STATUS
} from '../utils/errorConstants.js';

const removeUploadedFile = (file) => {
  if (file?.path) {
    fs.unlink(file.path, () => {});
  }
};

const wantsJson = (req) =>
  req.xhr ||
  (req.headers.accept && req.headers.accept.includes('application/json')) ||
  req.headers['x-requested-with'] === 'XMLHttpRequest';

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /admin/categories
export const getCategories = async (req, res) => {
  try {
    const search = req.query.search ? req.query.search.trim() : '';
    const status = ['active', 'unlisted'].includes(req.query.status) ? req.query.status : 'all';
    const deptFilter = req.query.department ? req.query.department.trim() : '';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 6);

    const filter = { isDeleted: false };
    if (status === 'active') filter.isListed = true;
    if (status === 'unlisted') filter.isListed = false;
    if (deptFilter) {
      filter.department = { $regex: `^${escapeRegex(deptFilter)}$`, $options: 'i' };
    }

    if (search) {
      const escaped = escapeRegex(search);
      filter.$or = [
        { department: { $regex: escaped, $options: 'i' } },
        { category: { $regex: escaped, $options: 'i' } },
        { subCategory: { $regex: escaped, $options: 'i' } }
      ];
    }

    const [filteredCount, allNonDeleted, allProducts] = await Promise.all([
      Category.countDocuments(filter),
      Category.find({ isDeleted: false }).select('department category subCategory isListed bannerImage'),
      Product.find({ isDeleted: false }).select('department category')
    ]);

    const totalPages = Math.max(1, Math.ceil(filteredCount / limit));
    const safePage = Math.min(page, totalPages);
    const safeSkip = (safePage - 1) * limit;

    const records = await Category.find(filter)
      .sort({ createdAt: -1 })
      .skip(safeSkip)
      .limit(limit);

    const totalAllCount = allNonDeleted.length;

    const oldInput = req.session.oldCategoryInput || {};
    delete req.session.oldCategoryInput;

    const taxonomyMap = {};
    const deptCategorySets = {};
    const deptSubCategoryCounts = {};
    const deptBannerMap = {};
    const deptBreakdown = {};
    const allCategoryPairs = new Set();

    const ensureDept = (dept) => {
      const clean = (dept || '').trim();
      if (!clean) return '';
      if (!taxonomyMap[clean]) taxonomyMap[clean] = [];
      if (!deptCategorySets[clean]) deptCategorySets[clean] = new Set();
      if (deptSubCategoryCounts[clean] === undefined) deptSubCategoryCounts[clean] = 0;
      if (!deptBreakdown[clean]) deptBreakdown[clean] = {};
      return clean;
    };

    allNonDeleted.forEach((item) => {
      const dept = ensureDept(item.department);
      const cat = (item.category || '').trim();
      if (!dept) return;

      if (cat) {
        if (!taxonomyMap[dept].includes(cat)) {
          taxonomyMap[dept].push(cat);
        }
        deptCategorySets[dept].add(cat);
        allCategoryPairs.add(`${dept.toLowerCase()}::${cat.toLowerCase()}`);

        if (!deptBreakdown[dept][cat]) deptBreakdown[dept][cat] = [];
        deptBreakdown[dept][cat].push({
          subCategory: item.subCategory,
          isListed: item.isListed
        });
      }

      if (item.subCategory && item.subCategory.trim() !== '') {
        deptSubCategoryCounts[dept] += 1;
      }

      if (item.bannerImage && !item.bannerImage.includes('default-category') && !deptBannerMap[dept]) {
        deptBannerMap[dept] = item.bannerImage;
      }
    });

    if (oldInput.department) {
      const pendingDept = ensureDept(oldInput.department);
      const pendingCat = (oldInput.category || '').trim();
      if (pendingDept && pendingCat && !taxonomyMap[pendingDept].includes(pendingCat)) {
        taxonomyMap[pendingDept].push(pendingCat);
      }
    }

    const deptCategoryCounts = {};
    Object.keys(taxonomyMap).forEach((dept) => {
      deptCategoryCounts[dept] = deptCategorySets[dept] ? deptCategorySets[dept].size : 0;
    });

    const deptProductCounts = {};
    allProducts.forEach((p) => {
      const dept = (p.department || '').trim();
      if (dept) {
        deptProductCounts[dept] = (deptProductCounts[dept] || 0) + 1;
      }
    });

    return res.render('admin/categories', {
      records,
      search,
      status,
      deptFilter,
      currentPage: safePage,
      totalPages,
      filteredCount,
      filteredTotalCount: filteredCount,
      totalAllCount,
      totalDistinctCategories: allCategoryPairs.size,
      taxonomyMap,
      deptBannerMap,
      deptCategoryCounts,
      deptSubCategoryCounts,
      deptProductCounts,
      deptBreakdown,
      oldInput,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Categories Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).send(CATEGORY_ERRORS.LOAD_FAILED);
  }
};

// POST /admin/categories/add
export const postAddCategory = async (req, res) => {
  const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
    removeUploadedFile(req.file);
    if (wantsJson(req)) {
      return res.status(status).json({ success: false, message: msg });
    }
    req.session.errorMessage = msg;
    req.session.oldCategoryInput = req.body;
    return res.redirect('/admin/categories');
  };

  try {
    const { department, category, subCategory, description, isListed } = req.body;
    const cleanDept = department ? department.trim() : '';
    const cleanCat = category ? category.trim() : '';
    const cleanSub = subCategory && subCategory.trim() ? subCategory.trim() : 'General';
    const cleanDesc = description ? description.trim() : '';

    if (!cleanDept || cleanDept.length < 2 || cleanDept.length > 40) {
      return fail(CATEGORY_ERRORS.INVALID_DEPT);
    }
    if (!cleanCat || cleanCat.length < 2 || cleanCat.length > 50) {
      return fail(CATEGORY_ERRORS.INVALID_CAT);
    }
    if (cleanSub.length < 2 || cleanSub.length > 50) {
      return fail(CATEGORY_ERRORS.INVALID_SUBCAT);
    }

    const duplicateCategoryName = await Category.findOne({
      department: { $regex: `^${escapeRegex(cleanDept)}$`, $options: 'i' },
      category: { $regex: `^${escapeRegex(cleanCat)}$`, $options: 'i' },
      isDeleted: false
    });

    if (duplicateCategoryName) {
      return fail(CATEGORY_ERRORS.duplicateInDept(cleanCat, cleanDept));
    }

    await Category.create({
      department: cleanDept,
      category: cleanCat,
      subCategory: cleanSub,
      bannerImage: req.file ? '/images/' + req.file.filename : '',
      description: cleanDesc,
      isListed: isListed === 'on' || isListed === 'true' || isListed === true
    });

    const successMsg = CATEGORY_MESSAGES.addedUnderDept(cleanCat, cleanDept);
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.CREATED).json({ success: true, message: successMsg });
    }

    req.session.successMessage = successMsg;
    return res.redirect('/admin/categories');
  } catch (error) {
    console.error('Add Category Error:', error);
    return fail(CATEGORY_ERRORS.ADD_FAILED, HTTP_STATUS.SERVER_ERROR);
  }
};

// POST / PATCH /admin/categories/edit/:id
export const postEditCategory = async (req, res) => {
  const { id } = req.params;

  const fail = (msg, status = HTTP_STATUS.BAD_REQUEST) => {
    removeUploadedFile(req.file);
    if (wantsJson(req)) {
      return res.status(status).json({ success: false, message: msg });
    }
    req.session.errorMessage = msg;
    return res.redirect('/admin/categories');
  };

  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return fail(CATEGORY_ERRORS.INVALID_ID);
    }

    const existing = await Category.findById(id);
    if (!existing || existing.isDeleted) {
      return fail(CATEGORY_ERRORS.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    const { department, category, subCategory, description, isListed } = req.body;
    const cleanDept = department ? department.trim() : '';
    const cleanCat = category ? category.trim() : '';
    const cleanSub = subCategory && subCategory.trim() ? subCategory.trim() : (existing.subCategory || 'General');
    const cleanDesc = description ? description.trim() : '';

    if (!cleanDept || cleanDept.length < 2 || cleanDept.length > 40) {
      return fail(CATEGORY_ERRORS.INVALID_DEPT_RANGE);
    }
    if (!cleanCat || cleanCat.length < 2 || cleanCat.length > 50) {
      return fail(CATEGORY_ERRORS.INVALID_CAT_RANGE);
    }
    if (cleanSub.length < 2 || cleanSub.length > 50) {
      return fail(CATEGORY_ERRORS.INVALID_SUBCAT);
    }

    const duplicateCategoryName = await Category.findOne({
      _id: { $ne: id },
      department: { $regex: `^${escapeRegex(cleanDept)}$`, $options: 'i' },
      category: { $regex: `^${escapeRegex(cleanCat)}$`, $options: 'i' },
      isDeleted: false
    });

    if (duplicateCategoryName) {
      return fail(CATEGORY_ERRORS.duplicateInDept(cleanCat, cleanDept));
    }

    const updateData = {
      department: cleanDept,
      category: cleanCat,
      subCategory: cleanSub,
      description: cleanDesc,
      isListed: isListed === 'on' || isListed === 'true' || isListed === true
    };

    if (req.file) {
      updateData.bannerImage = '/images/' + req.file.filename;
    }

    await Category.findByIdAndUpdate(id, updateData);

    const successMsg = CATEGORY_MESSAGES.updatedSuccessfully();
    if (wantsJson(req)) {
      return res.status(HTTP_STATUS.OK).json({ success: true, message: successMsg });
    }

    req.session.successMessage = successMsg;
    return res.redirect('/admin/categories');
  } catch (error) {
    console.error('Edit Category Error:', error);
    return fail(CATEGORY_ERRORS.UPDATE_FAILED, HTTP_STATUS.SERVER_ERROR);
  }
};

// PATCH /admin/categories/:id/toggle-status
export const toggleCategoryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.INVALID_RECORD_ID });
    }

    const record = await Category.findById(id);
    if (!record || record.isDeleted) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.NOT_FOUND });
    }

    record.isListed = !record.isListed;
    await record.save();

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      isListed: record.isListed,
      message: CATEGORY_MESSAGES.statusToggled(record.category, record.isListed)
    });
  } catch (error) {
    console.error('Toggle Category Status Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.STATUS_UPDATE_FAILED });
  }
};

// DELETE /admin/categories/:id
export const softDeleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.INVALID_RECORD_ID });
    }

    const deleted = await Category.findOneAndUpdate(
      { _id: id, isDeleted: false },
      { isDeleted: true, isListed: false }
    );
    if (!deleted) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.NOT_FOUND });
    }

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.deletedSuccessfully() });
  } catch (error) {
    console.error('Soft Delete Category Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.DELETE_FAILED });
  }
};

// DELETE /admin/categories/department/:department
export const deleteDepartment = async (req, res) => {
  try {
    const deptName = req.params.department ? decodeURIComponent(req.params.department).trim() : '';
    if (!deptName) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.DEPT_NAME_REQUIRED });
    }

    await Category.updateMany(
      { department: { $regex: `^${escapeRegex(deptName)}$`, $options: 'i' }, isDeleted: false },
      { $set: { isDeleted: true, isListed: false } }
    );

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.deptDeleted(deptName) });
  } catch (error) {
    console.error('Delete Department Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.DEPT_DELETE_FAILED });
  }
};