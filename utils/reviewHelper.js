import Order from '../models/Order.js';
import Review from '../models/Review.js';
import { ORDER_STATUSES, RETURN_STATUSES } from './errorConstants.js';
import { getReturnWindow } from './orderHelper.js';

export const REVIEWS_PER_PAGE = 5;
export const REVIEW_TITLE_MAX = 80;
export const REVIEW_COMMENT_MIN = 10;
export const REVIEW_COMMENT_MAX = 1000;

const REVIEW_SORTS = {
  newest: { createdAt: -1, _id: -1 },
  highest: { rating: -1, createdAt: -1, _id: -1 },
  lowest: { rating: 1, createdAt: -1, _id: -1 }
};

const EMPTY_RATING = { average: 0, count: 0 };

const roundRating = (value) => Math.round(Number(value || 0) * 10) / 10;

// Map of productId -> { average, count }, only for products that have reviews
export const getRatingMap = async (filter = {}) => {
  const rows = await Review.aggregate([
    { $match: { ...filter, isHidden: false } },
    { $group: { _id: '$productId', average: { $avg: '$rating' }, count: { $sum: 1 } } }
  ]);
  return new Map(
    rows.map((r) => [String(r._id), { average: roundRating(r.average), count: r.count }])
  );
};

// Average and number of all visible reviews in the store
export const getStoreRating = async () => {
  const [row] = await Review.aggregate([
    { $match: { isHidden: false } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } }
  ]);
  return row ? { average: roundRating(row.average), count: row.count } : EMPTY_RATING;
};

export const getProductRating = (ratingMap, productId) =>
  ratingMap.get(String(productId)) || EMPTY_RATING;

// A review opens only when the return period is over and the item was kept
export const getItemReviewState = (order, item) => {
  const returnStatus = order.returnRequest?.status || RETURN_STATUSES.NONE;
  const isKept =
    order.orderStatus === ORDER_STATUSES.DELIVERED &&
    !['CANCELLED', 'RETURNED'].includes(item.itemStatus) &&
    [RETURN_STATUSES.NONE, RETURN_STATUSES.REJECTED].includes(returnStatus);
  if (!isKept) return { canReview: false, reviewFrom: null };

  const { returnBy, isOpen } = getReturnWindow(order);
  return { canReview: !isOpen, reviewFrom: returnBy };
};

// Looks through all delivered orders of the customer that contain this product
export const getReviewEligibility = async (userId, productId) => {
  const orders = await Order.find({
    userId,
    orderStatus: ORDER_STATUSES.DELIVERED,
    'items.productId': productId
  })
    .sort({ createdAt: 1 })
    .lean();

  let reviewFrom = null;
  for (const order of orders) {
    const items = order.items.filter((i) => String(i.productId) === String(productId));
    for (const item of items) {
      const state = getItemReviewState(order, item);
      if (state.canReview) return { canReview: true, orderId: order._id, reviewFrom: null };
      if (state.reviewFrom && (!reviewFrom || state.reviewFrom < reviewFrom)) {
        reviewFrom = state.reviewFrom;
      }
    }
  }
  return { canReview: false, orderId: null, reviewFrom };
};

// "Asha Nair" is shown to other customers as "Asha N."
const getReviewerName = (user) => {
  const [first, ...rest] = (user?.name || '').trim().split(/\s+/);
  if (!first) return 'StrideX Customer';
  const last = rest.pop();
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
};

export const getProductReviews = async (productId, { sort, page }) => {
  const filter = { productId, isHidden: false };
  const activeSort = Object.hasOwn(REVIEW_SORTS, sort) ? sort : 'newest';

  const ratingRows = await Review.aggregate([
    { $match: filter },
    { $group: { _id: '$rating', count: { $sum: 1 } } }
  ]);
  const count = ratingRows.reduce((sum, r) => sum + r.count, 0);
  const total = ratingRows.reduce((sum, r) => sum + r._id * r.count, 0);
  const totalPages = Math.max(1, Math.ceil(count / REVIEWS_PER_PAGE));
  const currentPage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);

  const reviews = await Review.find(filter)
    .sort(REVIEW_SORTS[activeSort])
    .skip((currentPage - 1) * REVIEWS_PER_PAGE)
    .limit(REVIEWS_PER_PAGE)
    .populate('userId', 'name')
    .lean();

  return {
    average: count ? roundRating(total / count) : 0,
    count,
    breakdown: [5, 4, 3, 2, 1].map((stars) => {
      const starCount = ratingRows.find((r) => r._id === stars)?.count || 0;
      return { stars, count: starCount, percent: count ? Math.round((starCount / count) * 100) : 0 };
    }),
    list: reviews.map((r) => ({
      _id: r._id,
      rating: r.rating,
      title: r.title,
      comment: r.comment,
      createdAt: r.createdAt,
      reviewerName: getReviewerName(r.userId)
    })),
    sort: activeSort,
    currentPage,
    totalPages
  };
};
