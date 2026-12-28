import fs from 'fs';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import {
  GENERAL_SUB_CATEGORY,
  exactMatch,
  getCategoryFilter,
  isGeneral
} from '../utils/categoryHelper.js';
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

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');

const isValidLength = (value, min, max) => value.length >= min && value.length <= max;

const isChecked = (value) => value === 'on' || value === 'true' || value === true;

const toKey = (...parts) => parts.map((part) => (part || '').trim().toLowerCase()).join('|');

// "Running, Trail" -> ['Running', 'Trail']
const parseSubCategories = (value) => {
  const names = new Map();
  cleanText(value).split(',').forEach((part) => {
    const name = part.trim();
    if (!isGeneral(name) && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  });
  return [...names.values()];
};

// Reuse the saved spelling so "men" does not become a second department next to "Men"
const getDepartmentName = async (department, ignoredIds = []) => {
  const existing = await Category.findOne({
    _id: { $nin: ignoredIds },
    department: exactMatch(department),
    isDeleted: false
  });
  return existing ? existing.department : department;
};

const findCategoryRecord = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  return Category.findOne({ _id: id, isDeleted: false });
};

// Joins the records of the same department + category and adds their product counts
const groupCategories = (records, products) => {
  const groups = new Map();

  records.forEach((record) => {
    const key = toKey(record.department, record.category);
    if (!groups.has(key)) {
      groups.set(key, {
        _id: record._id,
        department: record.department.trim(),
        category: record.category.trim(),
        description: '',
        createdAt: record.createdAt,
        isListed: false,
        subCategories: [],
        unsavedSubCategories: []
      });
    }

    const group = groups.get(key);
    group.isListed = group.isListed || record.isListed;
    group.description = group.description || record.description;
    if (!isGeneral(record.subCategory)) {
      group.subCategories.push({ _id: record._id, name: record.subCategory, productCount: 0 });
    }
  });

  products.forEach((product) => {
    const group = groups.get(toKey(product.department, product.category));
    if (!group || isGeneral(product.subCategory)) return;

    const isSame = (name) => toKey(name) === toKey(product.subCategory);
    const saved = group.subCategories.find((sub) => isSame(sub.name));
    if (saved) {
      saved.productCount += 1;
    } else if (!group.unsavedSubCategories.some(isSame)) {
      group.unsavedSubCategories.push(product.subCategory);
    }
  });

  return [...groups.values()];
};

// GET /admin/categories
export const getCategories = async (req, res) => {
  try {
    const search = cleanText(req.query.search);
    const status = ['active', 'unlisted'].includes(req.query.status) ? req.query.status : 'all';
    const deptFilter = cleanText(req.query.department);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 6);

    const [allRecords, allProducts] = await Promise.all([
      Category.find({ isDeleted: false }).sort({ createdAt: -1 }).lean(),
      Product.find({ isDeleted: false }).select('department category subCategory').lean()
    ]);

    const allCategories = groupCategories(allRecords, allProducts);

    const taxonomyMap = {};
    const deptCategoryCounts = {};
    const deptSubCategoryCounts = {};
    allCategories.forEach((item) => {
      const dept = item.department;
      if (!taxonomyMap[dept]) taxonomyMap[dept] = [];
      taxonomyMap[dept].push(item.category);
      deptCategoryCounts[dept] = (deptCategoryCounts[dept] || 0) + 1;
      deptSubCategoryCounts[dept] = (deptSubCategoryCounts[dept] || 0) + item.subCategories.length;
    });

    const deptBannerMap = {};
    allRecords.forEach((record) => {
      const dept = record.department.trim();
      if (record.bannerImage && !record.bannerImage.includes('default-category') && !deptBannerMap[dept]) {
        deptBannerMap[dept] = record.bannerImage;
      }
    });

    const searchText = search.toLowerCase();
    const filtered = allCategories.filter((item) => {
      if (status === 'active' && !item.isListed) return false;
      if (status === 'unlisted' && item.isListed) return false;
      if (deptFilter && toKey(item.department) !== toKey(deptFilter)) return false;
      return [item.department, item.category, ...item.subCategories.map((sub) => sub.name)]
        .some((name) => name.toLowerCase().includes(searchText));
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / limit));
    const currentPage = Math.min(page, totalPages);
    const skip = (currentPage - 1) * limit;

    return res.render('admin/categories', {
      records: filtered.slice(skip, skip + limit),
      search,
      status,
      deptFilter,
      currentPage,
      totalPages,
      limit,
      filteredCount: filtered.length,
      totalCategories: allCategories.length,
      totalSubCategories: allCategories.reduce((sum, item) => sum + item.subCategories.length, 0),
      taxonomyMap,
      deptBannerMap,
      deptCategoryCounts,
      deptSubCategoryCounts,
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
    return res.redirect('/admin/categories');
  };

  try {
    const cleanDept = cleanText(req.body.department);
    const cleanCat = cleanText(req.body.category);
    const subCategories = parseSubCategories(req.body.subCategory);

    if (!isValidLength(cleanDept, 2, 40)) {
      return fail(CATEGORY_ERRORS.INVALID_DEPT);
    }
    if (!isValidLength(cleanCat, 2, 50)) {
      return fail(CATEGORY_ERRORS.INVALID_CAT);
    }
    if (subCategories.some((name) => !isValidLength(name, 2, 50))) {
      return fail(CATEGORY_ERRORS.INVALID_SUBCAT);
    }

    const department = await getDepartmentName(cleanDept);
    if (await Category.findOne(getCategoryFilter(department, cleanCat))) {
      return fail(CATEGORY_ERRORS.duplicateInDept(cleanCat, department));
    }

    const names = subCategories.length > 0 ? subCategories : [GENERAL_SUB_CATEGORY];
    await Category.insertMany(
      names.map((subCategory) => ({
        department,
        category: cleanCat,
        subCategory,
        bannerImage: req.file ? '/images/' + req.file.filename : '',
        description: cleanText(req.body.description),
        isListed: isChecked(req.body.isListed)
      }))
    );

    const successMsg = CATEGORY_MESSAGES.addedUnderDept(cleanCat, department);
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

    const existing = await findCategoryRecord(id);
    if (!existing) {
      return fail(CATEGORY_ERRORS.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    const cleanDept = cleanText(req.body.department);
    const cleanCat = cleanText(req.body.category);

    if (!isValidLength(cleanDept, 2, 40)) {
      return fail(CATEGORY_ERRORS.INVALID_DEPT_RANGE);
    }
    if (!isValidLength(cleanCat, 2, 50)) {
      return fail(CATEGORY_ERRORS.INVALID_CAT_RANGE);
    }

    const ownIds = await Category.find(
      getCategoryFilter(existing.department, existing.category)
    ).distinct('_id');
    const department = await getDepartmentName(cleanDept, ownIds);

    const duplicate = await Category.findOne({
      ...getCategoryFilter(department, cleanCat),
      _id: { $nin: ownIds }
    });
    if (duplicate) {
      return fail(CATEGORY_ERRORS.duplicateInDept(cleanCat, department));
    }

    const updateData = {
      department,
      category: cleanCat,
      description: cleanText(req.body.description),
      isListed: isChecked(req.body.isListed)
    };
    if (req.file) {
      updateData.bannerImage = '/images/' + req.file.filename;
    }

    await Category.updateMany({ _id: { $in: ownIds } }, { $set: updateData });

    // Products keep the names as text, so they must follow the new name
    await Product.updateMany(
      { department: exactMatch(existing.department), category: exactMatch(existing.category) },
      { $set: { department, category: cleanCat } }
    );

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

    const record = await findCategoryRecord(id);
    if (!record) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.NOT_FOUND });
    }

    const categoryFilter = getCategoryFilter(record.department, record.category);
    const isListed = !(await Category.exists({ ...categoryFilter, isListed: true }));
    await Category.updateMany(categoryFilter, { $set: { isListed } });

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      isListed,
      message: CATEGORY_MESSAGES.statusToggled(record.category, isListed)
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

    const record = await findCategoryRecord(id);
    if (!record) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.NOT_FOUND });
    }

    await Category.updateMany(getCategoryFilter(record.department, record.category), {
      $set: { isDeleted: true, isListed: false }
    });

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.deletedSuccessfully() });
  } catch (error) {
    console.error('Soft Delete Category Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.DELETE_FAILED });
  }
};

// DELETE /admin/categories/department/:department
export const deleteDepartment = async (req, res) => {
  try {
    const deptName = cleanText(req.params.department);
    if (!deptName) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.DEPT_NAME_REQUIRED });
    }

    await Category.updateMany(
      { department: exactMatch(deptName), isDeleted: false },
      { $set: { isDeleted: true, isListed: false } }
    );

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.deptDeleted(deptName) });
  } catch (error) {
    console.error('Delete Department Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.DEPT_DELETE_FAILED });
  }
};

// POST /admin/categories/:id/subcategories
export const addSubCategory = async (req, res) => {
  try {
    const parent = await findCategoryRecord(req.params.id);
    if (!parent) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.NOT_FOUND });
    }

    const name = cleanText(req.body.name);
    if (!isValidLength(name, 2, 50) || isGeneral(name)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.INVALID_SUBCAT });
    }

    const categoryFilter = getCategoryFilter(parent.department, parent.category);
    if (await Category.exists({ ...categoryFilter, subCategory: exactMatch(name) })) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: CATEGORY_ERRORS.duplicateSubCategory(name, parent.category)
      });
    }

    await Category.create({
      department: parent.department,
      category: parent.category,
      subCategory: name,
      bannerImage: parent.bannerImage,
      description: parent.description,
      isListed: Boolean(await Category.exists({ ...categoryFilter, isListed: true }))
    });

    return res.status(HTTP_STATUS.CREATED).json({
      success: true,
      message: CATEGORY_MESSAGES.subCategoryAdded(name, parent.category)
    });
  } catch (error) {
    console.error('Add Sub-Category Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.ADD_SUBCAT_FAILED });
  }
};

// PATCH /admin/categories/subcategories/:id
export const editSubCategory = async (req, res) => {
  try {
    const record = await findCategoryRecord(req.params.id);
    if (!record || isGeneral(record.subCategory)) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.SUBCAT_NOT_FOUND });
    }

    const name = cleanText(req.body.name);
    if (!isValidLength(name, 2, 50) || isGeneral(name)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: CATEGORY_ERRORS.INVALID_SUBCAT });
    }

    const duplicate = await Category.exists({
      ...getCategoryFilter(record.department, record.category),
      subCategory: exactMatch(name),
      _id: { $ne: record._id }
    });
    if (duplicate) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: CATEGORY_ERRORS.duplicateSubCategory(name, record.category)
      });
    }

    const oldName = record.subCategory;
    record.subCategory = name;
    await record.save();

    await Product.updateMany(
      {
        department: exactMatch(record.department),
        category: exactMatch(record.category),
        subCategory: exactMatch(oldName)
      },
      { $set: { subCategory: name } }
    );

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.updatedSuccessfully() });
  } catch (error) {
    console.error('Edit Sub-Category Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.UPDATE_SUBCAT_FAILED });
  }
};

// DELETE /admin/categories/subcategories/:id
export const deleteSubCategory = async (req, res) => {
  try {
    const record = await findCategoryRecord(req.params.id);
    if (!record || isGeneral(record.subCategory)) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, message: CATEGORY_ERRORS.SUBCAT_NOT_FOUND });
    }

    const productCount = await Product.countDocuments({
      department: exactMatch(record.department),
      category: exactMatch(record.category),
      subCategory: exactMatch(record.subCategory),
      isDeleted: false
    });
    if (productCount > 0) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: CATEGORY_ERRORS.subCategoryInUse(record.subCategory, productCount)
      });
    }

    // Keep the category itself when its last sub-category is removed
    const recordCount = await Category.countDocuments(getCategoryFilter(record.department, record.category));
    if (recordCount === 1) {
      record.subCategory = GENERAL_SUB_CATEGORY;
    } else {
      record.isDeleted = true;
      record.isListed = false;
    }
    await record.save();

    return res.status(HTTP_STATUS.OK).json({ success: true, message: CATEGORY_MESSAGES.deletedSuccessfully() });
  } catch (error) {
    console.error('Delete Sub-Category Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({ success: false, message: CATEGORY_ERRORS.DELETE_FAILED });
  }
};
