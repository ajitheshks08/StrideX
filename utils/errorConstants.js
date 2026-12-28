export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SERVER_ERROR: 500
};

export const COMMON_ERRORS = {
  INVALID_IMAGE_TYPE: 'Only JPG, PNG, and WebP image files are allowed.',
  SERVER_ERROR: 'Server Error',
  SOMETHING_WENT_WRONG: 'Something went wrong.',
  INVALID_JSON_PAYLOAD: 'Invalid JSON request payload.',
  INVALID_REQUEST_PAYLOAD: 'Invalid request payload.',
  PAGE_NOT_FOUND: 'Page not found.',
  FILE_TOO_LARGE: 'Image file is too large. Please upload a smaller image.',
  TOO_MANY_FILES: 'Too many image files uploaded.',
  TOO_MANY_VARIANT_FILES: 'Too many files uploaded. Maximum 6 photos allowed per colorway variant.',
  UPLOAD_FAILED: 'File upload failed.',
  INVALID_IMAGE_UPLOAD: 'Invalid image file uploaded.',
  UNEXPECTED_SERVER_ERROR: 'An unexpected server error occurred. Please try again later.',
  GENERIC_ERROR: 'Something went wrong!',
  notFoundRoute: (url) => `We couldn't find "${url}" on StrideX.`
};

export const UI_LABELS = {
  NOT_FOUND_TITLE: 'Page Not Found',
  SERVER_ERROR_TITLE: 'Something Went Wrong',
  BACK_TO_ADMIN: 'BACK TO ADMIN PORTAL →',
  RETURN_TO_HOME: 'RETURN TO STRIDEX HOME →',
  DEFAULT_HIGHLIGHTS: [
    'Responsive dual-density cushioning for all-day comfort',
    'Ultra-breathable engineered upper mesh',
    'Durable high-traction rubber outsole'
  ]
};

export const AUTH_ERRORS = {
  INVALID_NAME: 'Enter a valid name (2–50 letters only).',
  INVALID_EMAIL: 'Please enter a valid email address.',
  INVALID_PHONE: 'Please enter a valid 10-digit mobile number.',
  INVALID_EMAIL_PASSWORD: 'Please enter a valid email and password.',
  INVALID_ADMIN_EMAIL_PASSWORD: 'Please enter a valid admin email and password.',
  WEAK_PASSWORD: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
  WEAK_NEW_PASSWORD: 'New password must be at least 8 characters with uppercase, lowercase, number, and special character.',
  WEAK_ADMIN_KEY: 'New key must be at least 8 characters with uppercase, lowercase, number, and special character.',
  PASSWORD_MISMATCH: 'Passwords do not match.',
  NEW_PASSWORD_MISMATCH: 'New passwords do not match.',
  PASSWORD_FIELDS_REQUIRED: 'All password fields are required.',
  CURRENT_PASSWORD_INCORRECT: 'Current password is incorrect.',
  SAME_AS_CURRENT_PASSWORD: 'New password must be different from your current password.',
  GOOGLE_NO_LOCAL_PASSWORD: 'Google-linked accounts do not have a local password to change.',
  GOOGLE_SIGNIN_FAILED: 'Google sign-in failed. Please try again.',
  EMAIL_ALREADY_REGISTERED: 'Email is already registered.',
  EMAIL_USED_BY_OTHER: 'That email is already used by another account.',
  ACCOUNT_ALREADY_EXISTS: 'Account already exists. Please log in.',
  OTP_SEND_FAILED: 'Failed to send OTP. Check email settings.',
  OTP_SEND_RETRY: 'Failed to send OTP. Try again.',
  ADMIN_OTP_SEND_FAILED: 'Failed to send recovery email.',
  OTP_EXPIRED: 'OTP has expired. Please click Resend OTP.',
  RESET_OTP_EXPIRED: 'OTP expired. Please click Resend OTP.',
  EMAIL_CHANGE_OTP_EXPIRED: 'OTP expired. Please edit your profile again to request a new code.',
  INVALID_OTP: 'Invalid 6-digit OTP. Please try again.',
  INVALID_OR_EXPIRED_OTP: 'Invalid or expired 6-digit OTP.',
  INVALID_CREDENTIALS: 'Invalid email or password.',
  INVALID_ADMIN_CREDENTIALS: 'Invalid admin credentials.',
  ACCOUNT_BLOCKED: 'Your account has been blocked by the administrator.',
  GOOGLE_ONLY_ACCOUNT: 'This account uses Google Sign-In. Please click "Sign in with Google".',
  LOGIN_FAILED: 'Login failed.',
  CUSTOMER_NOT_FOUND: 'No customer account found with that email address.',
  ADMIN_NOT_FOUND: 'No administrator account found with that email.',
  INVALID_CUSTOMER_ID: 'Invalid customer ID.',
  CUSTOMER_NOT_FOUND_BY_ID: 'Customer not found.'
};

export const AUTH_MESSAGES = {
  ACCOUNT_VERIFIED: 'Account verified! Please sign in.',
  OTP_RESENT: 'A new OTP has been sent to your email!',
  RESET_OTP_VERIFIED: 'OTP Verified! Create your new password below.',
  PASSWORD_CHANGED: 'Password changed successfully! Please log in with your new password.',
  ADMIN_OTP_SENT: 'OTP sent to your administrator email!',
  ADMIN_KEY_UPDATED: 'Admin key updated! Please sign in.'
};

export const PROFILE_ERRORS = {
  UPDATE_FAILED: 'Failed to update profile.',
  EMAIL_VERIFY_FAILED: 'Email verification failed.',
  PASSWORD_CHANGE_FAILED: 'Failed to change password.',
  INVALID_RECIPIENT_NAME: 'Enter a valid recipient name (2–50 letters).',
  INVALID_PHONE_NUMBER: 'Enter a valid 10-digit phone number.',
  INVALID_STREET: 'Enter a valid street address (5–120 characters).',
  INVALID_CITY: 'Enter a valid city (2–50 letters).',
  INVALID_STATE: 'Enter a valid state (2–50 letters).',
  ADDRESS_NOT_FOUND: 'Address not found.',
  INVALID_PINCODE: 'Enter a valid 6-digit PIN code.',
  ADD_ADDRESS_FAILED: 'Failed to add address.',
  INVALID_ADDRESS_ID: 'Invalid address ID.',
  EDIT_ADDRESS_FAILED: 'Failed to update address.',
  DELETE_ADDRESS_FAILED: 'Failed to delete address.',
  DEFAULT_ADDRESS_FAILED: 'Failed to set default address.'
};

export const PROFILE_MESSAGES = {
  PROFILE_UPDATED: 'Profile updated successfully!',
  EMAIL_VERIFIED_UPDATED: 'Email updated and verified!',
  PASSWORD_CHANGED: 'Password changed successfully!',
  ADDRESS_ADDED: 'Address added!',
  ADDRESS_UPDATED: 'Address updated!',
  ADDRESS_DELETED: 'Address deleted.',
  DEFAULT_ADDRESS_UPDATED: 'Default address updated!'
};

export const EMAIL_TEMPLATES = {
  SIGNUP_OTP_SUBJECT: 'StrideX - Verify Your Account OTP',
  RESEND_SIGNUP_OTP_SUBJECT: 'StrideX - New Verification OTP',
  RESET_OTP_SUBJECT: 'StrideX - Password Reset OTP',
  RESEND_RESET_OTP_SUBJECT: 'StrideX - New Password Reset OTP',
  ADMIN_RECOVERY_OTP_SUBJECT: 'StrideX Admin - Key Recovery OTP',
  EMAIL_CHANGE_OTP_SUBJECT: 'StrideX - Verify Your New Email'
};

export const CATEGORY_ERRORS = {
  LOAD_FAILED: 'Failed to load categories.',
  INVALID_ID: 'Invalid category ID.',
  INVALID_RECORD_ID: 'Invalid ID.',
  NOT_FOUND: 'Category not found.',
  INVALID_DEPT: 'Please select or enter a valid Department (2–40 characters).',
  INVALID_DEPT_RANGE: 'Department must be between 2 and 40 characters.',
  DEPT_NAME_REQUIRED: 'Department name is required.',
  INVALID_CAT: 'Please select or enter a valid Category (2–50 characters).',
  INVALID_CAT_RANGE: 'Category must be between 2 and 50 characters.',
  INVALID_SUBCAT: 'Sub-Category must be between 2 and 50 characters.',
  ADD_FAILED: 'Failed to add category.',
  UPDATE_FAILED: 'Failed to update category.',
  STATUS_UPDATE_FAILED: 'Failed to update status.',
  DELETE_FAILED: 'Failed to delete.',
  DEPT_DELETE_FAILED: 'Failed to delete department.',
  SUBCAT_NOT_FOUND: 'Sub-category not found.',
  ADD_SUBCAT_FAILED: 'Failed to add sub-category.',
  UPDATE_SUBCAT_FAILED: 'Failed to update sub-category.',
  duplicateInDept: (category, department) => `Category "${category}" already exists under ${department}.`,
  duplicateSubCategory: (name, category) => `Sub-category "${name}" already exists under ${category}.`,
  subCategoryInUse: (name, count) =>
    `"${name}" is used by ${count} product${count === 1 ? '' : 's'}. Move them to another sub-category first.`
};

export const CATEGORY_MESSAGES = {
  updatedSuccessfully: () => 'Updated successfully!',
  addedUnderDept: (category, department) => `Added "${category}" under ${department}!`,
  subCategoryAdded: (name, category) => `Added "${name}" under ${category}!`,
  statusToggled: (category, isListed) => `${category} is now ${isListed ? 'Active' : 'Unlisted'}.`,
  deletedSuccessfully: () => 'Deleted successfully.',
  deptDeleted: (department) => `Deleted department "${department}".`
};

export const PRODUCT_ERRORS = {
  LOAD_ADD_PAGE_FAILED: 'Failed to load Add Product page.',
  LOAD_LIST_FAILED: 'Failed to load Product List.',
  INVALID_PRODUCT_ID: 'Invalid product ID.',
  INVALID_PRODUCT_OR_VARIANT_ID: 'Invalid product or variant ID.',
  INVALID_DRAFT_ID: 'Invalid draft ID.',
  NOT_FOUND: 'Product not found.',
  VARIANT_NOT_FOUND: 'Variant not found.',
  SIZE_NOT_FOUND: 'Size entry not found.',
  DRAFT_NOT_FOUND: 'Draft not found.',
  INVALID_NAME: 'Product name is required (2–80 characters).',
  INVALID_NAME_RANGE: 'Product name must be between 2 and 80 characters.',
  INVALID_DESCRIPTION: 'Product description must be at least 10 characters.',
  MISSING_TAXONOMY: 'Department, Category, and Sub-Category are required.',
  UNKNOWN_SUBCATEGORY: 'Choose a sub-category from the list, or add it on the Categories page first.',
  INVALID_BASE_REG_PRICE: 'Base regular price must be greater than 0.',
  INVALID_BASE_SALE_PRICE: 'Base sale price must be between 0 and Regular price.',
  INVALID_REG_PRICE: 'Regular price must be greater than 0.',
  INVALID_SALE_PRICE: 'Sale price must be between 0 and regular price.',
  NO_VARIANTS: 'Please configure at least 1 colorway variant with photos and size stock.',
  MISSING_COLOR_NAME: 'Every variant must have a colorway name.',
  SELECT_COLOR_NAME: 'Please select or enter a colorway name.',
  COLOR_NAME_REQUIRED: 'Colorway name is required.',
  INVALID_VARIANT_REG_PRICE: 'Variant regular price must be greater than 0.',
  INVALID_VARIANT_SALE_PRICE: 'Variant sale price must be between 0 and regular price.',
  INVALID_VARIANT_PHOTO_COUNT: 'Please add between 3 and 6 cropped photos for this colorway variant.',
  INVALID_EDIT_PHOTO_COUNT: 'Each colorway variant must have between 3 and 6 photos.',
  NO_SIZES_SELECTED: 'Please select at least one UK size and enter its stock quantity.',
  NO_SIZES_EDIT: 'Please select at least one UK size and stock quantity.',
  INVALID_STOCK_VALUE: 'Stock must be 0 or greater.',
  PUBLISH_EMPTY_PRODUCT: 'Cannot publish an empty product. Add and publish at least 1 colorway variant first.',
  PUBLISH_EMPTY_DRAFT: 'Cannot publish a draft without variants.',
  SAVE_FAILED: 'Failed to save product.',
  PUBLISH_DRAFT_FAILED: 'Failed to publish draft.',
  ADD_VARIANT_FAILED: 'Failed to add variant.',
  EDIT_VARIANT_FAILED: 'Failed to update variant.',
  STOCK_UPDATE_FAILED: 'Failed to update stock.',
  VARIANT_STATUS_FAILED: 'Failed to update variant status.',
  DELETE_VARIANT_FAILED: 'Failed to delete variant.',
  EDIT_PRODUCT_FAILED: 'Failed to update product.',
  PRODUCT_STATUS_FAILED: 'Failed to update product status.',
  DELETE_PRODUCT_FAILED: 'Failed to delete product.',
  duplicateVariantInProduct: (colorName) => `Duplicate variant name "${colorName}" is not allowed on the same product.`,
  duplicateVariantExists: (colorName) => `Variant "${colorName}" already exists for this product.`,
  invalidVariantRegPriceForColor: (colorName) => `Invalid regular price for variant "${colorName}".`,
  invalidVariantSalePriceForColor: (colorName) => `Sale price cannot exceed regular price for variant "${colorName}".`,
  invalidVariantPhotoCountForColor: (colorName) => `Please add between 3 and 6 photos for colorway "${colorName}".`,
  invalidSizeStockForColor: (size, colorName) => `Stock for size ${size} in "${colorName}" must be 0 or higher.`,
  noSizesForColor: (colorName) => `Please select at least one UK size and enter its stock quantity for "${colorName}".`,
  invalidSizeStock: (size) => `Stock for size ${size} must be 0 or higher.`
};

export const PRODUCT_MESSAGES = {
  PRODUCT_UPDATED: 'Product details updated successfully!',
  draftSaved: (name) => `Product "${name}" saved to Drafts! Click Drafts at the top to review or publish.`,
  productPublished: (name, count) => `Product "${name}" with ${count} variant(s) published live!`,
  variantDraftSaved: (colorName) => `Variant "${colorName}" saved as Unpublished Draft.`,
  variantPublished: (colorName, productName) => `Variant "${colorName}" published! ${productName} is now live.`,
  variantUpdated: (colorName) => `Variant "${colorName}" updated!`
};

export const SHOP_ERRORS = {
  LOAD_CATALOG_FAILED: 'Failed to load catalog.',
  LOAD_MENU_FAILED: 'Failed to load categories.',
  PRODUCT_NOT_FOUND_NOTICE: 'The requested footwear item could not be found.',
  PRODUCT_UNAVAILABLE_NOTICE: 'This product is currently unavailable or unlisted.',
  NO_ACTIVE_VARIANTS_NOTICE: 'This product has no active variants available right now.',
  CATEGORY_UNAVAILABLE_NOTICE: 'This product category is currently unavailable.',
  LOAD_DETAIL_FAILED: 'Unable to load product details right now.'
};

export const REVIEW_ERRORS = {
  PRODUCT_NOT_FOUND: 'This product could not be found.',
  NOT_FOUND: 'Review not found.',
  RATING_REQUIRED: 'Please choose a rating from 1 to 5 stars.',
  TITLE_TOO_LONG: (max) => `Title can have up to ${max} characters.`,
  COMMENT_LENGTH: (min, max) => `Your review must be ${min} to ${max} characters long.`,
  RETURN_PERIOD_OPEN: (date) =>
    `You can write a review after the return period ends on ${new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.`,
  NOT_PURCHASED: 'Only customers who bought and kept this product can review it.',
  ALREADY_REVIEWED: 'You have already reviewed this product. Refresh the page to edit your review.',
  SAVE_FAILED: 'Could not save the review. Please try again.'
};

export const REVIEW_MESSAGES = {
  ADDED: 'Thank you! Your review has been added.',
  UPDATED: 'Your review has been updated.',
  HIDDEN: 'Review hidden from customers.',
  SHOWN: 'Review is visible to customers again.'
};

export const WISHLIST_ERRORS = {
  LOAD_FAILED: 'Failed to load wishlist.',
  SIGN_IN_REQUIRED: 'Please sign in to save items to your wishlist.',
  SIGN_IN_FIRST: 'Please sign in first.',
  INVALID_PRODUCT: 'Invalid product selected.',
  PRODUCT_UNAVAILABLE: 'This product is currently unavailable.',
  CATEGORY_UNAVAILABLE: 'This product category is currently unavailable.',
  NO_ACTIVE_VARIANTS: 'No active colorways available for this product.',
  INVALID_VARIANT: 'Invalid colorway variant selected.',
  COLORWAY_UNAVAILABLE: 'Selected colorway is unavailable.',
  INVALID_SIZE: 'Selected UK size is invalid for this colorway.',
  ADD_FAILED: 'Failed to add item to wishlist.',
  INVALID_ITEM: 'Invalid wishlist item.',
  WISHLIST_NOT_FOUND: 'Wishlist not found.',
  ITEM_NOT_FOUND: 'Item was not found in your wishlist.',
  REMOVE_FAILED: 'Failed to remove item from wishlist.',
  alreadyExistsMessage: (productName, colorName, size) =>
    size
      ? `Already added: ${productName} (${colorName}, ${size}) is already in your wishlist.`
      : `Already added: ${productName} (${colorName}) is already in your wishlist.`
};

export const WISHLIST_MESSAGES = {
  removedFromWishlist: () => 'Removed from your wishlist.',
  addedToWishlist: (productName, colorName, size) =>
    size
      ? `Added ${productName} (${colorName}, ${size}) to your wishlist!`
      : `Added ${productName} (${colorName}) to your wishlist!`
};

export const CART_ERRORS = {
  LOAD_FAILED: 'Failed to load shopping cart.',
  SIGN_IN_REQUIRED: 'Please sign in to add items to your cart.',
  INVALID_PRODUCT: 'Invalid product selected.',
  PRODUCT_UNAVAILABLE: 'This product is currently unavailable or unlisted.',
  CATEGORY_UNAVAILABLE: 'This product category is currently unavailable.',
  COLORWAY_UNAVAILABLE: 'Selected colorway is no longer available.',
  INVALID_SIZE: 'Please select a valid UK size.',
  ADD_FAILED: 'Could not add item to cart.',
  INVALID_ITEM: 'Invalid cart item.',
  INVALID_ACTION: 'Invalid quantity action.',
  CART_NOT_FOUND: 'Cart not found.',
  ITEM_NOT_FOUND: 'Cart item not found.',
  MIN_QTY_REACHED: 'Minimum quantity is 1.',
  UPDATE_QTY_FAILED: 'Failed to update quantity.',
  REMOVE_ITEM_FAILED: 'Failed to remove item.',
  UNAVAILABLE_PRODUCT_REASON: 'Product is no longer available',
  UNAVAILABLE_VARIANT_REASON: 'Colorway is no longer available',
  UNAVAILABLE_ITEM_NAME: 'Unavailable Item',
  OUT_OF_STOCK_REASON: 'Out of Stock',
  outOfStockMessage: (size, colorName) => `Size ${size} in ${colorName} is out of stock.`,
  onlyLeftReason: (stock) => `Only ${stock} left`,
  invalidQtyRange: (maxQty) => `Quantity must be between 1 and ${maxQty}.`,
  maxStockOrLimitMessage: (stock, maxQty, sizeLabel = '') =>
    stock < maxQty
      ? `Only ${stock} pair(s) available in stock${sizeLabel ? ` for ${sizeLabel}` : ''}.`
      : `Maximum ${maxQty} pairs allowed per item.`
};

export const CART_MESSAGES = {
  addedToCart: (productName, colorName, size) =>
    `Added ${productName} (${colorName}, ${size}) to your cart!`
};

export const ORDER_STATUSES = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  SHIPPED: 'Shipped',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  PARTIALLY_CANCELLED: 'Partially Cancelled',
  CANCELLED: 'Cancelled'
};

export const PAYMENT_STATUSES = {
  PENDING: 'Pending',
  PAID: 'Paid',
  FAILED: 'Failed',
  REFUND_INITIATED: 'Refund Initiated',
  PARTIALLY_REFUNDED: 'Partially Refunded',
  REFUNDED: 'Refunded'
};

export const RETURN_STATUSES = {
  NONE: 'None',
  REQUESTED: 'Requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  COMPLETED: 'Completed'
};

export const ORDER_ERRORS = {
  CART_EMPTY: 'Your cart is empty.',
  STOCK_ISSUE_IN_CART: 'Some items in your cart are out of stock or exceed available quantity.',
  INVALID_ADDRESS: 'Please select a valid delivery address.',
  ADDRESS_NOT_FOUND: 'Selected delivery address was not found.',
  INVALID_PAYMENT_METHOD: 'Please select a valid payment method (COD, Razorpay, or Wallet).',
  INVALID_COUPON: 'Invalid or expired coupon code.',
  COUPON_NOT_STARTED: 'This coupon is not active yet.',
  COUPON_NOT_ASSIGNED: 'This coupon is not assigned to your account.',
  COUPON_LIMIT_REACHED: 'This coupon has reached its total usage limit.',
  COUPON_ALREADY_USED: 'You have already used this coupon.',
  COD_LIMIT_EXCEEDED: (maxAmt) =>
    `Cash on Delivery is not available for orders above ₹${maxAmt.toLocaleString('en-IN')}. Please pay with Razorpay.`,
  COUPON_MIN_ORDER: (minAmt) => `Minimum order amount of ₹${minAmt} is required for this coupon.`,
  INSUFFICIENT_STOCK: (name, size) => `Insufficient stock for ${name} (${size}).`,
  ORDER_CREATION_FAILED: 'Failed to place order. Please try again.',
  ORDER_NOT_FOUND: 'Order not found.',
  UNAUTHORIZED_ORDER_ACCESS: 'You are not authorized to access this order.',
  PAYMENT_SIGNATURE_INVALID: 'Payment signature verification failed.',
  PAYMENT_VERIFICATION_FAILED: 'Could not verify Razorpay payment.',
  RETRY_NOT_ALLOWED: 'Only failed or pending Razorpay orders can be retried.',
  RETRY_COUPON_UNAVAILABLE: 'The coupon on this order is no longer available. Please place a new order.',
  PAYMENT_START_FAILED: 'Could not start the Razorpay payment. Please retry from your order.',
  PAYMENT_ORDER_MISMATCH: 'This payment does not belong to this order.',
  WALLET_BALANCE_CHANGED: 'Store credit balance changed. Please retry.',
  WALLET_INSUFFICIENT: 'Insufficient wallet balance. Select Razorpay or COD for the remaining balance.',
  ITEM_CANCEL_UNPAID: 'Complete the payment before cancelling single items, or cancel the whole order.',
  CANCEL_PAYMENT_FAILED: 'The payment for this order failed, so there is nothing to cancel.',
  STATUS_PAYMENT_FAILED: 'The status cannot be changed because the payment for this order failed.',
  STATUS_PAYMENT_PENDING: 'This order is not paid yet, so it can only be cancelled.',
  CANCEL_REASON_REQUIRED: 'Please enter a cancellation reason. The customer will see it.',
  RETURN_WINDOW_EXPIRED: (days) =>
    `Return window expired. Returns are only allowed within ${days} days of delivery.`,
  CANCEL_NOT_ALLOWED: 'This order cannot be cancelled at its current stage.',
  RETURN_NOT_ELIGIBLE: 'Returns are only allowed for delivered orders.',
  RETURN_REASON_REQUIRED: 'Please provide a reason for your return request.',
  RETURN_ALREADY_PROCESSED: 'A return request has already been submitted for this order.',
  INVALID_STATUS_TRANSITION: (from, to) => `Cannot change order status from ${from} to ${to}.`,
  INVALID_RETURN_ACTION: 'Invalid return review action.'
};

export const ORDER_MESSAGES = {
  COUPON_APPLIED: (code) => `Coupon ${code} applied!`,
  COUPON_REMOVED: 'Coupon removed.',
  ADDRESS_FOR_ORDER: 'Using this address for this order.',
  COD_PLACED: 'Order placed successfully with Cash on Delivery!',
  RAZORPAY_VERIFIED: 'Payment verified and order confirmed!',
  PAYMENT_FAILED: 'Payment could not be completed. You can retry without creating a duplicate order.',
  WALLET_PAID: 'Order paid with wallet.',
  PAID_ITEM_UNAVAILABLE:
    'Sorry, an item sold out before your payment was confirmed. The order was cancelled and your money is being refunded.',
  PAYMENT_REFUNDED: 'This order could not be confirmed, so your payment is being refunded.',
  ORDER_CANCELLED: 'Order cancelled successfully.',
  RETURN_REQUESTED: 'Return request submitted.',
  RETURN_REVIEWED: (action) => `Return request ${action.toLowerCase()}.`
};