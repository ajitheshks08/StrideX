import Category from '../models/Category.js';

// Placeholder used when a category has no sub-category yet
export const GENERAL_SUB_CATEGORY = 'General';

export const escapeRegex = (str = '') => String(str).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const exactMatch = (str) => ({ $regex: `^${escapeRegex(str)}$`, $options: 'i' });

export const isGeneral = (name) =>
  !name || name.trim().toLowerCase() === GENERAL_SUB_CATEGORY.toLowerCase();

// A category is stored as one record per sub-category, this matches all of them
export const getCategoryFilter = (department, category) => ({
  department: exactMatch(department),
  category: exactMatch(category),
  isDeleted: false
});

export const findActiveCategory = (product) =>
  Category.findOne({ ...getCategoryFilter(product.department, product.category), isListed: true });

export const findSubCategory = (department, category, subCategory) =>
  Category.findOne({
    ...getCategoryFilter(department, category),
    subCategory: exactMatch(subCategory),
    isListed: true
  });

// { department: { category: [subCategories] } }
export const buildTaxonomy = (categories) => {
  const taxonomy = {};
  categories.forEach(({ department, category, subCategory }) => {
    if (!taxonomy[department]) taxonomy[department] = {};
    if (!taxonomy[department][category]) taxonomy[department][category] = [];
    const subCategories = taxonomy[department][category];
    if (!isGeneral(subCategory) && !subCategories.includes(subCategory)) {
      subCategories.push(subCategory);
    }
  });
  return taxonomy;
};
