import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Review from '../models/Review.js';
import { HTTP_STATUS, REVIEW_ERRORS, REVIEW_MESSAGES } from '../utils/errorConstants.js';
import {
  REVIEW_COMMENT_MAX,
  REVIEW_COMMENT_MIN,
  REVIEW_TITLE_MAX,
  getReviewEligibility
} from '../utils/reviewHelper.js';

const DUPLICATE_KEY_CODE = 11000;

const toText = (value) => (typeof value === 'string' ? value.trim() : '');

// POST /product/:id/reviews (adds the review, or updates the one already written)
export const postReview = async (req, res) => {
  const fail = (message, status = HTTP_STATUS.BAD_REQUEST) =>
    res.status(status).json({ success: false, message });

  try {
    const { id } = req.params;
    const userId = req.session.user.id;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return fail(REVIEW_ERRORS.PRODUCT_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    const rating = Number(req.body?.rating);
    const title = toText(req.body?.title);
    const comment = toText(req.body?.comment);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return fail(REVIEW_ERRORS.RATING_REQUIRED);
    }
    if (title.length > REVIEW_TITLE_MAX) {
      return fail(REVIEW_ERRORS.TITLE_TOO_LONG(REVIEW_TITLE_MAX));
    }
    if (comment.length < REVIEW_COMMENT_MIN || comment.length > REVIEW_COMMENT_MAX) {
      return fail(REVIEW_ERRORS.COMMENT_LENGTH(REVIEW_COMMENT_MIN, REVIEW_COMMENT_MAX));
    }

    const product = await Product.exists({ _id: id, isDeleted: false });
    if (!product) {
      return fail(REVIEW_ERRORS.PRODUCT_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    const existingReview = await Review.findOne({ productId: id, userId });
    if (existingReview) {
      Object.assign(existingReview, { rating, title, comment });
      await existingReview.save();
      return res.status(HTTP_STATUS.OK).json({ success: true, message: REVIEW_MESSAGES.UPDATED });
    }

    const { canReview, orderId, reviewFrom } = await getReviewEligibility(userId, id);
    if (!canReview) {
      return fail(
        reviewFrom ? REVIEW_ERRORS.RETURN_PERIOD_OPEN(reviewFrom) : REVIEW_ERRORS.NOT_PURCHASED,
        HTTP_STATUS.FORBIDDEN
      );
    }

    await Review.create({ productId: id, userId, orderId, rating, title, comment });
    return res.status(HTTP_STATUS.CREATED).json({ success: true, message: REVIEW_MESSAGES.ADDED });
  } catch (error) {
    if (error.code === DUPLICATE_KEY_CODE) {
      return fail(REVIEW_ERRORS.ALREADY_REVIEWED);
    }
    console.error('Post Review Error:', error);
    return fail(REVIEW_ERRORS.SAVE_FAILED, HTTP_STATUS.SERVER_ERROR);
  }
};

// PATCH /admin/reviews/:id/toggle-status (hide or show a review)
export const toggleReviewStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const review = mongoose.Types.ObjectId.isValid(id) ? await Review.findById(id) : null;
    if (!review) {
      return res
        .status(HTTP_STATUS.NOT_FOUND)
        .json({ success: false, message: REVIEW_ERRORS.NOT_FOUND });
    }

    review.isHidden = !review.isHidden;
    await review.save();
    return res.status(HTTP_STATUS.OK).json({
      success: true,
      isHidden: review.isHidden,
      message: review.isHidden ? REVIEW_MESSAGES.HIDDEN : REVIEW_MESSAGES.SHOWN
    });
  } catch (error) {
    console.error('Toggle Review Error:', error);
    return res
      .status(HTTP_STATUS.SERVER_ERROR)
      .json({ success: false, message: REVIEW_ERRORS.SAVE_FAILED });
  }
};
