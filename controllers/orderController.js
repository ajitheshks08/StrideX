import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import Cart from '../models/Cart.js';
import Address from '../models/Address.js';
import Product from '../models/Product.js';
import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import User from '../models/User.js';
import { creditWallet, debitWallet } from '../utils/wallet.js';
import { validateAddress } from '../utils/validator.js';
import {
  COD_MAX_ORDER_AMOUNT,
  FREE_SHIPPING_THRESHOLD,
  getOrderCharges
} from '../utils/pricing.js';
import { getRazorpayClient, verifyRazorpaySignature } from '../config/razorpay.js';
import {
  HTTP_STATUS,
  ORDER_ERRORS,
  ORDER_MESSAGES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RETURN_STATUSES
} from '../utils/errorConstants.js';

const EXPECTED_DELIVERY_DAYS = 7;

const generateOrderNumber = () => {
  const stamp = Date.now().toString().slice(-6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `STX-${stamp}-${rand}`;
};

const isValidStatusRegex = (val) => String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const withSession = (query, session) => (session ? query.session(session) : query);

const addExpectedDelivery = (ord) => {
  if (!ord) return ord;
  const baseTime = new Date(ord.createdAt || Date.now()).getTime();
  return {
    ...ord,
    expectedDeliveryDate: new Date(baseTime + EXPECTED_DELIVERY_DAYS * 24 * 60 * 60 * 1000)
  };
};

const syncSessionStoreCredit = async (req) => {
  const userId = req.session?.user?.id;
  if (!userId) return;
  const userDoc = await User.findById(userId).select('storeCredit').lean();
  if (userDoc) {
    req.session.user.storeCredit = Number(userDoc.storeCredit || 0);
  }
};

const getChargeableAmount = (order) => {
  const payable = Number(order.pricing?.payableAmount || 0);
  const creditApplied = Number(order.pricing?.storeCreditApplied || 0);
  if (order.pricing?.remainingPayable != null) {
    return Math.max(0, Number(order.pricing.remainingPayable));
  }
  return Math.max(0, payable - creditApplied);
};

const roundMoney = (amount) => Math.round(Number(amount || 0) * 100) / 100;

// Store credit used + amount paid (or due) by Razorpay/COD
export const getOrderPaidTotal = (order) => {
  if (order.pricing?.remainingPayable == null) {
    return Number(order.pricing?.payableAmount || 0);
  }
  return roundMoney(
    Number(order.pricing.storeCreditApplied || 0) + Number(order.pricing.remainingPayable)
  );
};

const validateCouponForUser = (coupon, userId, subtotal) => {
  const now = new Date();
  if (!coupon || !coupon.isActive) {
    return { error: ORDER_ERRORS.INVALID_COUPON };
  }
  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    return { error: ORDER_ERRORS.COUPON_NOT_STARTED };
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt) < now) {
    return { error: ORDER_ERRORS.INVALID_COUPON };
  }
  if (coupon.assignedTo && String(coupon.assignedTo) !== String(userId)) {
    return { error: ORDER_ERRORS.COUPON_NOT_ASSIGNED };
  }

  const perUserLimit = Math.max(1, Number(coupon.usageLimitPerUser || 1));
  const userEntry = (coupon.usedBy || []).find(
    (u) => String(u.userId) === String(userId)
  );
  if (userEntry && Number(userEntry.usedCount || 0) >= perUserLimit) {
    return { error: ORDER_ERRORS.COUPON_ALREADY_USED };
  }
  if (
    coupon.totalUsageLimit != null &&
    Number(coupon.usedCount || 0) >= Number(coupon.totalUsageLimit)
  ) {
    return { error: ORDER_ERRORS.COUPON_LIMIT_REACHED };
  }
  if (subtotal < (coupon.minOrderAmount || 0)) {
    return { error: ORDER_ERRORS.COUPON_MIN_ORDER(coupon.minOrderAmount) };
  }

  return { ok: true };
};

const getCouponDiscount = (coupon, subtotal) => {
  let discount =
    coupon.discountType === 'PERCENT'
      ? Math.round((subtotal * coupon.discountValue) / 100)
      : coupon.discountValue;

  if (coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0) {
    discount = Math.min(discount, coupon.maxDiscountAmount);
  }
  return Math.min(discount, subtotal);
};

// Coupons shown at checkout: usable ones first, the rest with the reason
const getCheckoutCoupons = async (userId, subtotal) => {
  const now = new Date();
  const coupons = await Coupon.find({
    isActive: true,
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $or: [{ isPersonal: false, assignedTo: null }, { assignedTo: userId }] }
    ]
  }).lean();

  return coupons
    .map((coupon) => {
      const check = validateCouponForUser(coupon, userId, subtotal);
      return {
        code: coupon.code,
        description: coupon.description,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        maxDiscountAmount: coupon.maxDiscountAmount,
        minOrderAmount: coupon.minOrderAmount,
        isEligible: !check.error,
        reason: check.error || '',
        discount: check.error ? 0 : getCouponDiscount(coupon, subtotal)
      };
    })
    .filter((coupon) => coupon.reason !== ORDER_ERRORS.COUPON_LIMIT_REACHED)
    .sort((a, b) => Number(b.isEligible) - Number(a.isEligible) || b.discount - a.discount);
};

const consumeCouponForUser = async ({ couponCode, userId, session }) => {
  if (!couponCode) return null;

  const coupon = await withSession(Coupon.findOne({ code: couponCode }), session);
  if (!coupon) throw new Error(`VALIDATION:${ORDER_ERRORS.INVALID_COUPON}`);

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const perUserLimit = Math.max(1, Number(coupon.usageLimitPerUser || 1));
  const sessionOpt = session ? { session } : {};

  const existingUserUpdate = await Coupon.findOneAndUpdate(
    {
      _id: coupon._id,
      isActive: true,
      $and: [
        {
          $or: [
            { totalUsageLimit: null },
            { $expr: { $lt: ['$usedCount', '$totalUsageLimit'] } }
          ]
        },
        {
          usedBy: {
            $elemMatch: {
              userId: userObjectId,
              usedCount: { $lt: perUserLimit }
            }
          }
        }
      ]
    },
    {
      $inc: { usedCount: 1, 'usedBy.$.usedCount': 1 },
      $set: { 'usedBy.$.lastUsedAt': new Date() }
    },
    { returnDocument: 'after', ...sessionOpt }
  );

  if (existingUserUpdate) return existingUserUpdate;

  const newUserUpdate = await Coupon.findOneAndUpdate(
    {
      _id: coupon._id,
      isActive: true,
      'usedBy.userId': { $ne: userObjectId },
      $or: [
        { totalUsageLimit: null },
        { $expr: { $lt: ['$usedCount', '$totalUsageLimit'] } }
      ]
    },
    {
      $inc: { usedCount: 1 },
      $push: {
        usedBy: {
          userId: userObjectId,
          usedCount: 1,
          lastUsedAt: new Date()
        }
      }
    },
    { returnDocument: 'after', ...sessionOpt }
  );

  if (!newUserUpdate) {
    throw new Error('VALIDATION:Coupon usage limit reached (per-user or total limit).');
  }

  return newUserUpdate;
};

export const releaseCouponUse = async ({ couponCode, userId, session = null }) => {
  if (!couponCode) return;
  await Coupon.updateOne(
    {
      code: couponCode,
      usedCount: { $gt: 0 },
      usedBy: { $elemMatch: { userId, usedCount: { $gt: 0 } } }
    },
    { $inc: { usedCount: -1, 'usedBy.$.usedCount': -1 } },
    session ? { session } : {}
  );
};

const isStandaloneTxError = (err) =>
  err?.code === 20 ||
  err?.codeName === 'IllegalOperation' ||
  /Transaction numbers are only allowed on a replica set member or mongos/i.test(
    err?.message || ''
  );

async function runWithOptionalTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session, []);
    });
    return result;
  } catch (err) {
    if (!isStandaloneTxError(err)) {
      throw err;
    }

    // Standalone MongoDB has no rollback, so undo the finished steps ourselves
    const undoSteps = [];
    try {
      return await work(null, undoSteps);
    } catch (workError) {
      for (const undo of undoSteps.reverse()) {
        try {
          await undo();
        } catch (undoError) {
          console.error('Undo Step Error:', undoError);
        }
      }
      throw workError;
    }
  } finally {
    await session.endSession();
  }
}

export const hydrateOrdersWithProducts = async (orders = []) => {
  const isArray = Array.isArray(orders);
  const list = isArray ? orders : orders ? [orders] : [];
  if (!list.length) return isArray ? [] : null;

  const productIds = [
    ...new Set(
      list.flatMap((ord) =>
        (ord?.items || [])
          .map((item) => (item?.productId ? String(item.productId) : ''))
          .filter(Boolean)
      )
    )
  ];

  if (!productIds.length) {
    return isArray ? list : list[0];
  }

  const products = await Product.find({ _id: { $in: productIds } })
    .select('name sku variants')
    .lean();

  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const hydrated = list.map((ord) => ({
    ...ord,
    items: (ord?.items || []).map((item) => {
      const prod = item?.productId ? productMap.get(String(item.productId)) : null;
      const variant = prod?.variants?.find((v) => String(v._id) === String(item.variantId));
      const sizeObj = variant?.sizes?.find((s) => s.size === item.size);
      const thumb =
        variant?.images?.find((img) => img.isThumbnail)?.url ||
        variant?.images?.[0]?.url ||
        item.imageUrl;

      const resolvedName = prod?.name || item.productName;
      return {
        ...item,
        productName: resolvedName,
        displayName: resolvedName,
        colorName: variant?.colorName || item.colorName,
        sku: sizeObj?.sku || prod?.sku || item.sku || '',
        imageUrl: thumb || '/images/default-category.png'
      };
    })
  }));

  return isArray ? hydrated : hydrated[0];
};

const resolveCheckoutCartAndPricing = async (userId, couponCode = '', session = null) => {
  const cart = await withSession(Cart.findOne({ userId }), session);
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    return { error: ORDER_ERRORS.CART_EMPTY, status: HTTP_STATUS.BAD_REQUEST };
  }

  const orderItems = [];
  let regularSubtotal = 0;
  let productSavings = 0;
  let subtotal = 0;
  let hasStockIssue = false;

  for (const item of cart.items) {
    const product = await withSession(Product.findById(item.productId), session);
    if (!product || product.isDeleted || !product.isListed) {
      hasStockIssue = true;
      continue;
    }

    const variant = product.variants.id(item.variantId);
    if (!variant || variant.isDeleted || variant.isDraft || !variant.isListed) {
      hasStockIssue = true;
      continue;
    }

    const sizeObj = (variant.sizes || []).find((s) => s.size === item.size);
    const availableStock = sizeObj ? sizeObj.stock || 0 : 0;
    if (!sizeObj || availableStock < item.quantity) {
      hasStockIssue = true;
      continue;
    }

    const unitPrice = Number(
      variant.salePrice ?? product.salePrice ?? variant.regularPrice ?? product.regularPrice ?? 0
    );
    const regularUnitPrice = Number(
      sizeObj.regularPrice ?? variant.regularPrice ?? product.regularPrice ?? unitPrice
    );
    const effectiveRegularPrice = Math.max(regularUnitPrice, unitPrice);
    const lineTotal = unitPrice * item.quantity;
    const lineRegularTotal = effectiveRegularPrice * item.quantity;
    const itemSavings = Math.max(0, lineRegularTotal - lineTotal);
    const thumb = variant.images?.find((img) => img.isThumbnail) || variant.images?.[0];

    regularSubtotal += lineRegularTotal;
    productSavings += itemSavings;
    subtotal += lineTotal;

    orderItems.push({
      productId: product._id,
      variantId: variant._id,
      productName: product.name,
      sku: sizeObj.sku || product.sku || '',
      colorName: variant.colorName,
      size: sizeObj.size,
      imageUrl: thumb?.url || '/images/default-category.png',
      regularPrice: effectiveRegularPrice,
      unitPrice,
      quantity: item.quantity,
      lineTotal,
      itemSavings,
      stockDeducted: false,
      stockRestored: false
    });
  }

  if (orderItems.length === 0 || hasStockIssue) {
    return { error: ORDER_ERRORS.STOCK_ISSUE_IN_CART, status: HTTP_STATUS.BAD_REQUEST };
  }

  let discount = 0;
  let appliedCouponCode = '';
  const cleanCode = (couponCode || '').trim().toUpperCase();

  if (cleanCode) {
    const coupon = await withSession(Coupon.findOne({ code: cleanCode }), session);
    const check = validateCouponForUser(coupon, userId, subtotal);
    if (check.error) {
      return { error: check.error, isCouponError: true, status: HTTP_STATUS.BAD_REQUEST };
    }

    discount = getCouponDiscount(coupon, subtotal);
    appliedCouponCode = coupon.code;
  }

  const discountedSubtotal = Math.max(0, subtotal - discount);
  const { shippingCharge, handlingFee } = getOrderCharges(subtotal);
  const payableAmount = Math.max(0, discountedSubtotal + shippingCharge + handlingFee);
  const totalSaved = productSavings + discount;

  return {
    cart,
    orderItems,
    pricing: {
      regularSubtotal,
      productSavings,
      productDiscount: productSavings,
      subtotal,
      discount,
      couponDiscount: discount,
      totalSaved,
      couponCode: appliedCouponCode,
      shippingCharge,
      handlingFee,
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      payableAmount,
      storeCreditApplied: 0,
      remainingPayable: payableAmount
    }
  };
};

const deductOrderItemsStock = async (items, session = null) => {
  for (const item of items) {
    if (item.stockDeducted) continue;

    const updated = await Product.findOneAndUpdate(
      {
        _id: item.productId,
        isDeleted: false,
        variants: {
          $elemMatch: {
            _id: item.variantId,
            isDeleted: false,
            sizes: {
              $elemMatch: {
                size: item.size,
                stock: { $gte: item.quantity }
              }
            }
          }
        }
      },
      {
        $inc: { 'variants.$[v].sizes.$[s].stock': -item.quantity }
      },
      {
        arrayFilters: [{ 'v._id': item.variantId }, { 's.size': item.size }],
        returnDocument: 'after',
        ...(session ? { session } : {})
      }
    );

    if (!updated) {
      throw new Error(`STOCK_CONFLICT:${item.productName}:${item.size}`);
    }
    item.stockDeducted = true;
  }
};

export const restoreOrderItemsStock = async (items, session = null) => {
  for (const item of items) {
    if (!item.stockDeducted || item.stockRestored) continue;

    await Product.findOneAndUpdate(
      {
        _id: item.productId,
        'variants._id': item.variantId
      },
      {
        $inc: { 'variants.$[v].sizes.$[s].stock': item.quantity }
      },
      {
        arrayFilters: [{ 'v._id': item.variantId }, { 's.size': item.size }],
        ...(session ? { session } : {})
      }
    );
    item.stockRestored = true;
  }
};

// Gives back the store credit and coupon held by an unpaid Razorpay order
const releaseOrderHold = async (order) => {
  const heldCredit = Number(order.pricing?.storeCreditApplied || 0);
  if (heldCredit > 0) {
    const released = await Order.findOneAndUpdate(
      { _id: order._id, 'pricing.storeCreditApplied': heldCredit },
      {
        $set: {
          'pricing.storeCreditApplied': 0,
          'pricing.remainingPayable': order.pricing.payableAmount,
          'pricing.storeCreditReleased': heldCredit
        }
      }
    );
    if (released) {
      await creditWallet({
        userId: order.userId,
        amount: heldCredit,
        source: 'ORDER_REFUND',
        note: `Payment not completed for order #${order.orderNumber}`,
        orderId: order._id
      });
    }
  }

  if (order.pricing?.couponCode && !order.pricing.couponReleased) {
    const released = await Order.findOneAndUpdate(
      { _id: order._id, 'pricing.couponReleased': { $ne: true } },
      { $set: { 'pricing.couponReleased': true } }
    );
    if (released) {
      await releaseCouponUse({ couponCode: order.pricing.couponCode, userId: order.userId });
    }
  }
};

const markOrderPaymentFailed = async (orderId, reason) => {
  const order = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentMethod: 'RAZORPAY',
      orderStatus: ORDER_STATUSES.PENDING,
      paymentStatus: PAYMENT_STATUSES.PENDING
    },
    { $set: { paymentStatus: PAYMENT_STATUSES.FAILED, 'razorpay.lastError': reason } },
    { returnDocument: 'after' }
  );
  if (!order) return;

  await Payment.updateMany(
    { orderId: order._id, method: 'RAZORPAY', status: 'Created' },
    { $set: { status: 'Failed', failureReason: reason } }
  );
  await releaseOrderHold(order);
};

// Takes the store credit and coupon again when a failed order is retried
const holdOrderAgain = async (order) => {
  await runWithOptionalTransaction(async (session, undoSteps) => {
    const sessionOpt = session ? { session } : {};
    const { couponCode, couponReleased, payableAmount } = order.pricing;
    const updates = {};

    if (couponCode && couponReleased) {
      await consumeCouponForUser({ couponCode, userId: order.userId, session });
      undoSteps.push(() => releaseCouponUse({ couponCode, userId: order.userId }));
      updates['pricing.couponReleased'] = false;
    }

    const releasedCredit = Number(order.pricing.storeCreditReleased || 0);
    if (releasedCredit > 0) {
      const userDoc = await withSession(User.findById(order.userId).select('storeCredit'), session);
      const credit = Math.min(releasedCredit, Number(userDoc?.storeCredit || 0));
      if (credit > 0) {
        const walletEntry = {
          userId: order.userId,
          amount: credit,
          source: 'ORDER_PAYMENT',
          orderId: order._id
        };
        await debitWallet({ ...walletEntry, note: `Used for order #${order.orderNumber}`, session });
        undoSteps.push(() =>
          creditWallet({
            ...walletEntry,
            source: 'ORDER_REFUND',
            note: `Payment not completed for order #${order.orderNumber}`
          })
        );
      }
      updates['pricing.storeCreditApplied'] = credit;
      updates['pricing.remainingPayable'] = roundMoney(payableAmount - credit);
      updates['pricing.storeCreditReleased'] = 0;
    }

    if (Object.keys(updates).length > 0) {
      await Order.updateOne({ _id: order._id }, { $set: updates }, sessionOpt);
    }
  });
};

const findOutOfStockItem = async (items) => {
  for (const item of items) {
    const inStock = await Product.exists({
      _id: item.productId,
      isDeleted: false,
      variants: {
        $elemMatch: {
          _id: item.variantId,
          isDeleted: false,
          sizes: { $elemMatch: { size: item.size, stock: { $gte: item.quantity } } }
        }
      }
    });
    if (!inStock) return item;
  }
  return null;
};

// Sends a captured payment back when its order cannot be confirmed
const refundUnconfirmedPayment = async ({ order, paymentDoc, gatewayPayment, reason, cancelOrder }) => {
  if (cancelOrder) {
    await releaseOrderHold(order);
    await Order.updateOne(
      { _id: order._id, orderStatus: ORDER_STATUSES.PENDING },
      {
        $set: {
          orderStatus: ORDER_STATUSES.CANCELLED,
          paymentStatus: PAYMENT_STATUSES.REFUND_INITIATED,
          'razorpay.razorpayPaymentId': gatewayPayment.id,
          'razorpay.lastError': reason,
          'items.$[].itemStatus': 'CANCELLED',
          'items.$[].cancelReason': reason,
          'items.$[].cancelledAt': new Date(),
          cancellation: { reason, cancelledAt: new Date(), cancelledBy: null }
        }
      }
    );
  }

  let refundStatus = PAYMENT_STATUSES.REFUND_INITIATED;
  let refundId = '';
  let refundNote = `₹${paymentDoc.amount} refund started to the original payment method`;

  // Razorpay releases an authorized (not captured) payment by itself
  if (gatewayPayment.status === 'captured') {
    try {
      const refund = await getRazorpayClient().payments.refund(gatewayPayment.id, {
        amount: Math.round(paymentDoc.amount * 100),
        notes: { orderId: String(order._id), reason }
      });
      refundId = refund.id;
      if (refund.status === 'processed') refundStatus = PAYMENT_STATUSES.REFUNDED;
    } catch (error) {
      console.error('Razorpay Refund Error:', error);
      if (error?.statusCode >= 400 && error.statusCode < 500) {
        // Razorpay rejected the refund, so return the money as store credit
        await creditWallet({
          userId: order.userId,
          amount: paymentDoc.amount,
          source: 'ORDER_REFUND',
          note: `Refund for order #${order.orderNumber}`,
          orderId: order._id
        });
        refundStatus = PAYMENT_STATUSES.REFUNDED;
        refundNote = `₹${paymentDoc.amount} refunded to store credit`;
      } else {
        refundNote = `₹${paymentDoc.amount} refund not confirmed by Razorpay — check payment ${gatewayPayment.id}`;
      }
    }
  }

  await Payment.updateOne(
    { _id: paymentDoc._id },
    { $set: { status: refundStatus, razorpayRefundId: refundId, failureReason: reason } }
  );

  const freshOrder = await Order.findById(order._id).select('orderStatus').lean();
  await Order.updateOne(
    { _id: order._id },
    {
      $push: {
        statusHistory: { status: freshOrder.orderStatus, note: `${reason} • ${refundNote}` }
      },
      ...(cancelOrder
        ? {
            $set: { paymentStatus: refundStatus },
            $inc: { refundedAmount: Number(order.pricing.payableAmount || 0) }
          }
        : {})
    }
  );
};

export const getCheckoutPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const couponCode = String(req.query.coupon || req.session.checkoutCoupon || '');

    const [addresses, firstResolved, userDoc] = await Promise.all([
      Address.find({ userId }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      resolveCheckoutCartAndPricing(userId, couponCode),
      User.findById(userId).select('name email storeCredit').lean()
    ]);

    // A coupon that no longer works should not block the whole checkout
    let resolved = firstResolved;
    let couponError = '';
    if (resolved.isCouponError) {
      couponError = resolved.error;
      resolved = await resolveCheckoutCartAndPricing(userId, '');
    }

    if (resolved.error) {
      req.session.errorMessage = resolved.error;
      return res.redirect('/cart');
    }
    req.session.checkoutCoupon = resolved.pricing.couponCode;

    const coupons = await getCheckoutCoupons(userId, resolved.pricing.subtotal);

    const sessionUser = {
      ...req.session.user,
      storeCredit: Number(userDoc?.storeCredit ?? req.session.user.storeCredit ?? 0)
    };
    req.session.user.storeCredit = sessionUser.storeCredit;

    return res.render('user/checkout', {
      user: sessionUser,
      addresses,
      items: resolved.orderItems,
      pricing: resolved.pricing,
      coupons,
      couponError,
      codMaxAmount: COD_MAX_ORDER_AMOUNT,
      razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
      error: res.locals.errorMessage,
      message: res.locals.successMessage
    });
  } catch (error) {
    console.error('Get Checkout Error:', error);
    req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    return res.redirect('/cart');
  }
};

// Checks an address that is used for this order only
export const checkCheckoutAddress = (req, res) => {
  const { error, address } = validateAddress(req.body);
  if (error) {
    return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: error });
  }
  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: ORDER_MESSAGES.ADDRESS_FOR_ORDER,
    address
  });
};

export const applyCheckoutCoupon = async (req, res) => {
  try {
    const userId = req.session.user.id;
    // An empty code removes the applied coupon
    const code = String(req.body.couponCode || '').trim().toUpperCase();

    const resolved = await resolveCheckoutCartAndPricing(userId, code);
    if (resolved.error) {
      return res.status(resolved.status || HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: resolved.error
      });
    }

    req.session.checkoutCoupon = resolved.pricing.couponCode;
    return res.status(HTTP_STATUS.OK).json({
      success: true,
      message: resolved.pricing.couponCode
        ? ORDER_MESSAGES.COUPON_APPLIED(resolved.pricing.couponCode)
        : ORDER_MESSAGES.COUPON_REMOVED,
      pricing: resolved.pricing
    });
  } catch (error) {
    console.error('Apply Coupon Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({
      success: false,
      message: ORDER_ERRORS.INVALID_COUPON
    });
  }
};

export const placeOrder = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const {
      addressMode,
      addressId,
      newAddress,
      saveToProfile,
      paymentMethod,
      couponCode,
      useStoreCredit
    } = req.body;

    const wantsStoreCredit = Boolean(useStoreCredit);
    const rawMethod = String(paymentMethod || '').toUpperCase();
    const method = ['COD', 'RAZORPAY', 'WALLET'].includes(rawMethod) ? rawMethod : 'RAZORPAY';

    let shippingAddress = null;

    if (addressMode === 'new') {
      const { error, address } = validateAddress(newAddress);
      if (error) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, message: error });
      }

      let savedDoc = null;
      if (saveToProfile) {
        const existingCount = await Address.countDocuments({ userId });
        savedDoc = await Address.create({
          ...address,
          userId,
          isDefault: existingCount === 0
        });
      }

      shippingAddress = {
        addressId: savedDoc?._id || null,
        ...address
      };
    } else {
      if (!addressId || !mongoose.Types.ObjectId.isValid(addressId)) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          message: ORDER_ERRORS.INVALID_ADDRESS
        });
      }

      const address = await Address.findOne({ _id: addressId, userId }).lean();
      if (!address) {
        return res.status(HTTP_STATUS.NOT_FOUND).json({
          success: false,
          message: ORDER_ERRORS.ADDRESS_NOT_FOUND
        });
      }

      shippingAddress = {
        addressId: address._id,
        fullName: address.fullName,
        phone: address.phone,
        street: address.street,
        city: address.city,
        state: address.state,
        pincode: address.pincode
      };
    }

    let updatedWalletBalance = null;
    let storeCreditUsed = 0;
    let remainingPayable = 0;
    let effectivePaymentMethod = method;

    const createdOrder = await runWithOptionalTransaction(async (session, undoSteps) => {
      const sessionOpt = session ? { session } : {};
      const orderObjectId = new mongoose.Types.ObjectId();
      const orderNumber = generateOrderNumber();
      const resolved = await resolveCheckoutCartAndPricing(
        userId,
        String(couponCode ?? req.session.checkoutCoupon ?? ''),
        session
      );

      if (resolved.error) {
        throw new Error(`VALIDATION:${resolved.error}`);
      }

      if (resolved.pricing.couponCode) {
        await consumeCouponForUser({
          couponCode: resolved.pricing.couponCode,
          userId,
          session
        });
        undoSteps.push(() =>
          releaseCouponUse({ couponCode: resolved.pricing.couponCode, userId })
        );
      }

      const totalPayable = Number(resolved.pricing.payableAmount || 0);
      const items = resolved.orderItems.map((i) => ({ ...i }));

      const userDoc = await withSession(
        User.findById(userId).select('storeCredit'),
        session
      );
      const availableCredit = Math.max(0, Number(userDoc?.storeCredit || 0));

      if (method === 'WALLET' && availableCredit < totalPayable) {
        throw new Error(`VALIDATION:${ORDER_ERRORS.WALLET_INSUFFICIENT}`);
      }

      const isPaidByWallet = wantsStoreCredit && availableCredit >= totalPayable;
      if (method === 'COD' && !isPaidByWallet && totalPayable > COD_MAX_ORDER_AMOUNT) {
        throw new Error(`VALIDATION:${ORDER_ERRORS.COD_LIMIT_EXCEEDED(COD_MAX_ORDER_AMOUNT)}`);
      }

      if ((wantsStoreCredit || method === 'WALLET') && availableCredit > 0) {
        storeCreditUsed = Math.min(availableCredit, totalPayable);
        updatedWalletBalance = await debitWallet({
          userId,
          amount: storeCreditUsed,
          source: 'ORDER_PAYMENT',
          note: `Used for order #${orderNumber}`,
          orderId: orderObjectId,
          session
        });
        undoSteps.push(() =>
          creditWallet({
            userId,
            amount: storeCreditUsed,
            source: 'ORDER_REFUND',
            note: `Order #${orderNumber} was not placed`,
            orderId: orderObjectId
          })
        );
      }

      remainingPayable = Math.max(0, Math.round((totalPayable - storeCreditUsed) * 100) / 100);

      if (remainingPayable === 0 && storeCreditUsed > 0) {
        effectivePaymentMethod = 'WALLET';
      }

      const isImmediateReserve =
        effectivePaymentMethod === 'COD' || effectivePaymentMethod === 'WALLET';

      if (isImmediateReserve) {
        undoSteps.push(() => restoreOrderItemsStock(items));
        await deductOrderItemsStock(items, session);
      }

      const initialOrderStatus = isImmediateReserve
        ? ORDER_STATUSES.CONFIRMED
        : ORDER_STATUSES.PENDING;

      const paymentStatus =
        remainingPayable === 0 ? PAYMENT_STATUSES.PAID : PAYMENT_STATUSES.PENDING;

      const breakdownNote =
        storeCreditUsed > 0 && remainingPayable > 0
          ? `Split: ₹${storeCreditUsed} Store Credit + ₹${remainingPayable} ${effectivePaymentMethod}`
          : storeCreditUsed > 0 && remainingPayable === 0
            ? `Paid 100% via Store Credit (₹${storeCreditUsed})`
            : effectivePaymentMethod === 'COD'
              ? 'COD order initialized'
              : 'Awaiting Razorpay payment';

      const [orderDoc] = await Order.create(
        [
          {
            _id: orderObjectId,
            orderNumber,
            userId,
            items,
            shippingAddress,
            pricing: {
              ...resolved.pricing,
              storeCreditApplied: storeCreditUsed,
              remainingPayable
            },
            paymentMethod: effectivePaymentMethod,
            paymentStatus,
            orderStatus: initialOrderStatus,
            statusHistory: [
              { status: ORDER_STATUSES.PENDING, note: breakdownNote },
              ...(isImmediateReserve
                ? [
                    {
                      status: ORDER_STATUSES.CONFIRMED,
                      note: `Confirmed & stock reserved (${breakdownNote})`
                    }
                  ]
                : [])
            ]
          }
        ],
        sessionOpt
      );
      undoSteps.push(() => Order.deleteOne({ _id: orderObjectId }));

      const paymentDocs = [];
      if (storeCreditUsed > 0) {
        paymentDocs.push({
          orderId: orderDoc._id,
          userId,
          method: 'WALLET',
          amount: storeCreditUsed,
          currency: 'INR',
          status: 'Paid',
          verifiedAt: new Date()
        });
      }
      if (remainingPayable > 0) {
        paymentDocs.push({
          orderId: orderDoc._id,
          userId,
          method: effectivePaymentMethod,
          amount: remainingPayable,
          currency: 'INR',
          status: 'Created'
        });
      }
      if (paymentDocs.length > 0) {
        undoSteps.push(() => Payment.deleteMany({ orderId: orderObjectId }));
        await Payment.create(paymentDocs, { ...sessionOpt, ordered: true });
      }

      if (isImmediateReserve) {
        await Cart.updateOne({ userId }, { $set: { items: [] } }, sessionOpt);
      }

      return orderDoc;
    });

    delete req.session.checkoutCoupon;
    if (updatedWalletBalance != null && req.session.user) {
      req.session.user.storeCredit = updatedWalletBalance;
    }

    if (remainingPayable === 0 || effectivePaymentMethod !== 'RAZORPAY') {
      return res.status(HTTP_STATUS.CREATED).json({
        success: true,
        paymentMethod: effectivePaymentMethod,
        orderId: createdOrder._id,
        orderNumber: createdOrder.orderNumber,
        storeCreditUsed,
        remainingPayable,
        walletBalance: updatedWalletBalance,
        redirectUrl: `/checkout/success/${createdOrder._id}`,
        message: effectivePaymentMethod === 'WALLET' ? ORDER_MESSAGES.WALLET_PAID : ORDER_MESSAGES.COD_PLACED
      });
    }

    let rzpOrder;
    try {
      rzpOrder = await getRazorpayClient().orders.create({
        amount: Math.round(remainingPayable * 100),
        currency: 'INR',
        receipt: createdOrder.orderNumber,
        notes: {
          orderId: createdOrder._id.toString(),
          userId,
          storeCreditUsed: String(storeCreditUsed)
        }
      });
    } catch (error) {
      console.error('Create Razorpay Order Error:', error);
      await markOrderPaymentFailed(createdOrder._id, ORDER_ERRORS.PAYMENT_START_FAILED);
      await syncSessionStoreCredit(req);
      return res.status(HTTP_STATUS.SERVER_ERROR).json({
        success: false,
        redirectUrl: `/checkout/failed/${createdOrder._id}`,
        message: ORDER_ERRORS.PAYMENT_START_FAILED
      });
    }

    await Promise.all([
      Order.updateOne(
        { _id: createdOrder._id },
        { $set: { 'razorpay.razorpayOrderId': rzpOrder.id } }
      ),
      Payment.findOneAndUpdate(
        { orderId: createdOrder._id, method: 'RAZORPAY' },
        { $set: { razorpayOrderId: rzpOrder.id } },
        { sort: { createdAt: -1 } }
      )
    ]);

    return res.status(HTTP_STATUS.CREATED).json({
      success: true,
      paymentMethod: 'RAZORPAY',
      orderId: createdOrder._id,
      orderNumber: createdOrder.orderNumber,
      storeCreditUsed,
      remainingPayable,
      keyId: process.env.RAZORPAY_KEY_ID,
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      customer: {
        name: shippingAddress.fullName,
        email: req.session.user.email,
        contact: shippingAddress.phone
      }
    });
  } catch (error) {
    const msg = String(error?.message || '');
    if (msg === 'INSUFFICIENT_WALLET') {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.WALLET_BALANCE_CHANGED
      });
    }
    if (msg.startsWith('VALIDATION:')) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: msg.replace('VALIDATION:', '')
      });
    }
    if (msg.startsWith('STOCK_CONFLICT:')) {
      const [, pName, sz] = msg.split(':');
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.INSUFFICIENT_STOCK(pName, sz)
      });
    }
    console.error('Place Order Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({
      success: false,
      message: ORDER_ERRORS.ORDER_CREATION_FAILED
    });
  }
};

export const verifyRazorpayPayment = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const orderId = String(req.body.orderId || '');
    const razorpayOrderId = String(req.body.razorpay_order_id || '');
    const razorpayPaymentId = String(req.body.razorpay_payment_id || '');
    const razorpaySignature = String(req.body.razorpay_signature || '');

    const order = mongoose.Types.ObjectId.isValid(orderId)
      ? await Order.findOne({ _id: orderId, userId })
      : null;
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    const sendVerified = () =>
      res.status(HTTP_STATUS.OK).json({
        success: true,
        orderNumber: order.orderNumber,
        redirectUrl: `/checkout/success/${order._id}`,
        message: ORDER_MESSAGES.RAZORPAY_VERIFIED
      });

    if (
      order.paymentStatus === PAYMENT_STATUSES.PAID &&
      order.razorpay?.razorpayPaymentId === razorpayPaymentId
    ) {
      return sendVerified();
    }

    const failVerification = async (message, reason = message) => {
      await markOrderPaymentFailed(order._id, reason);
      await syncSessionStoreCredit(req);
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        redirectUrl: `/checkout/failed/${order._id}`,
        message
      });
    };

    const validSig = verifyRazorpaySignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature
    });
    if (!validSig) {
      return failVerification(ORDER_ERRORS.PAYMENT_SIGNATURE_INVALID);
    }

    // The Razorpay order must be one we created for this exact order
    const paymentDoc = await Payment.findOne({
      orderId: order._id,
      userId,
      method: 'RAZORPAY',
      razorpayOrderId
    });
    if (!paymentDoc) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.PAYMENT_ORDER_MISMATCH
      });
    }

    const gatewayPayment = await getRazorpayClient().payments.fetch(razorpayPaymentId);
    if (
      !['captured', 'authorized'].includes(gatewayPayment.status) ||
      gatewayPayment.order_id !== razorpayOrderId ||
      Number(gatewayPayment.amount) !== Math.round(paymentDoc.amount * 100)
    ) {
      return failVerification(
        ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED,
        `Gateway status: ${gatewayPayment.status}`
      );
    }

    // Only one request can process this payment
    const claimedPayment = await Payment.findOneAndUpdate(
      { _id: paymentDoc._id, status: { $in: ['Created', 'Authorized', 'Failed'] } },
      { $set: { status: 'Paid', razorpayPaymentId, failureReason: '', verifiedAt: new Date() } },
      { returnDocument: 'after' }
    );
    if (!claimedPayment) {
      return res.status(HTTP_STATUS.OK).json({
        success: false,
        redirectUrl: `/orders/${order._id}`,
        message: ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED
      });
    }

    try {
      await runWithOptionalTransaction(async (session, undoSteps) => {
        const sessionOpt = session ? { session } : {};
        const txOrder = await withSession(Order.findById(order._id), session);
        if (
          !txOrder ||
          txOrder.orderStatus !== ORDER_STATUSES.PENDING ||
          ![PAYMENT_STATUSES.PENDING, PAYMENT_STATUSES.FAILED].includes(txOrder.paymentStatus)
        ) {
          throw new Error('ORDER_CLOSED');
        }

        // A late payment can arrive after its store credit was given back, so take it again
        if (txOrder.pricing.remainingPayable != null) {
          const creditNeeded = roundMoney(txOrder.pricing.payableAmount - claimedPayment.amount);
          const creditGap = roundMoney(creditNeeded - txOrder.pricing.storeCreditApplied);
          const walletEntry = { userId, amount: Math.abs(creditGap), orderId: txOrder._id };
          const takeCredit = (tx) =>
            debitWallet({
              ...walletEntry,
              source: 'ORDER_PAYMENT',
              note: `Used for order #${txOrder.orderNumber}`,
              session: tx
            });
          const giveCredit = (tx) =>
            creditWallet({
              ...walletEntry,
              source: 'ORDER_REFUND',
              note: `Unused credit from order #${txOrder.orderNumber}`,
              session: tx
            });

          if (creditGap > 0) {
            await takeCredit(session);
            undoSteps.push(() => giveCredit(null));
          } else if (creditGap < 0) {
            await giveCredit(session);
            undoSteps.push(() => takeCredit(null));
          }
          txOrder.pricing.storeCreditApplied = creditNeeded;
          txOrder.pricing.remainingPayable = claimedPayment.amount;
          txOrder.pricing.storeCreditReleased = 0;
        }

        undoSteps.push(() => restoreOrderItemsStock(txOrder.items));
        await deductOrderItemsStock(txOrder.items, session);

        txOrder.paymentStatus = PAYMENT_STATUSES.PAID;
        txOrder.orderStatus = ORDER_STATUSES.CONFIRMED;
        txOrder.razorpay = {
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature,
          lastError: ''
        };
        txOrder.statusHistory.push({
          status: ORDER_STATUSES.CONFIRMED,
          note: `Razorpay payment verified (${razorpayPaymentId})`
        });
        await txOrder.save(sessionOpt);
      });
    } catch (error) {
      const msg = String(error?.message || '');
      const isStockConflict = msg.startsWith('STOCK_CONFLICT:');

      if (!isStockConflict && msg !== 'ORDER_CLOSED' && msg !== 'INSUFFICIENT_WALLET') {
        // Unexpected error: allow the same payment to be verified again
        await Payment.updateOne({ _id: claimedPayment._id }, { $set: { status: 'Created' } });
        throw error;
      }

      const [, pName, sz] = msg.split(':');
      const latestOrder = await Order.findById(order._id);
      await refundUnconfirmedPayment({
        order: latestOrder,
        paymentDoc: claimedPayment,
        gatewayPayment,
        reason: isStockConflict
          ? ORDER_ERRORS.INSUFFICIENT_STOCK(pName, sz)
          : ORDER_MESSAGES.PAYMENT_REFUNDED,
        cancelOrder: msg !== 'ORDER_CLOSED'
      });
      await syncSessionStoreCredit(req);

      const message = isStockConflict
        ? ORDER_MESSAGES.PAID_ITEM_UNAVAILABLE
        : ORDER_MESSAGES.PAYMENT_REFUNDED;
      req.session.errorMessage = message;
      return res.status(HTTP_STATUS.CONFLICT).json({
        success: false,
        redirectUrl: `/orders/${order._id}`,
        message
      });
    }

    await Cart.updateOne({ userId }, { $set: { items: [] } });
    await syncSessionStoreCredit(req);
    return sendVerified();
  } catch (error) {
    console.error('Verify Razorpay Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({
      success: false,
      message: ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED
    });
  }
};

export const markRazorpayPaymentFailed = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { orderId } = req.body;
    const reason = String(req.body.reason || '').trim().slice(0, 200);

    const order = await Order.findOne({ _id: orderId, userId });
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    await markOrderPaymentFailed(order._id, reason || ORDER_MESSAGES.PAYMENT_FAILED);
    await syncSessionStoreCredit(req);

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      redirectUrl: `/checkout/failed/${order._id}`
    });
  } catch (error) {
    console.error('Mark Payment Failed Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({
      success: false,
      message: ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED
    });
  }
};

export const getOrderSuccessPage = async (req, res) => {
  const order = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!order) return res.redirect('/orders');
  await syncSessionStoreCredit(req);
  return res.render('user/orderSuccess', {
    user: req.session.user,
    order: addExpectedDelivery(order)
  });
};

export const getOrderFailedPage = async (req, res) => {
  const order = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!order) return res.redirect('/orders');
  return res.render('user/orderFailed', {
    user: req.session.user,
    order: addExpectedDelivery(order),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || ''
  });
};

export const retryRazorpayPayment = async (req, res) => {
  try {
    const userId = req.session.user.id;
    let order = await Order.findOne({ _id: req.params.orderId, userId });

    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    if (
      order.paymentMethod !== 'RAZORPAY' ||
      order.orderStatus !== ORDER_STATUSES.PENDING ||
      ![PAYMENT_STATUSES.PENDING, PAYMENT_STATUSES.FAILED].includes(order.paymentStatus)
    ) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.RETRY_NOT_ALLOWED
      });
    }

    // Don't take money for an item that is already sold out
    const soldOutItem = await findOutOfStockItem(order.items);
    if (soldOutItem) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.INSUFFICIENT_STOCK(soldOutItem.productName, soldOutItem.size)
      });
    }

    const reopened = await Order.findOneAndUpdate(
      {
        _id: order._id,
        orderStatus: ORDER_STATUSES.PENDING,
        paymentStatus: PAYMENT_STATUSES.FAILED
      },
      { $set: { paymentStatus: PAYMENT_STATUSES.PENDING } },
      { returnDocument: 'after' }
    );
    if (reopened) {
      try {
        await holdOrderAgain(reopened);
      } catch (error) {
        await Order.updateOne(
          { _id: order._id, paymentStatus: PAYMENT_STATUSES.PENDING },
          { $set: { paymentStatus: PAYMENT_STATUSES.FAILED } }
        );
        if (String(error?.message || '').startsWith('VALIDATION:')) {
          return res.status(HTTP_STATUS.BAD_REQUEST).json({
            success: false,
            message: ORDER_ERRORS.RETRY_COUPON_UNAVAILABLE
          });
        }
        throw error;
      }
    }

    order = await Order.findById(order._id);
    const chargeAmount = getChargeableAmount(order);

    let rzpOrder;
    try {
      rzpOrder = await getRazorpayClient().orders.create({
        amount: Math.round(chargeAmount * 100),
        currency: 'INR',
        receipt: `${order.orderNumber}-R${Date.now().toString().slice(-3)}`,
        notes: { orderId: order._id.toString(), retry: 'true' }
      });

      await Payment.create({
        orderId: order._id,
        userId,
        method: 'RAZORPAY',
        amount: chargeAmount,
        status: 'Created',
        razorpayOrderId: rzpOrder.id
      });
      await Order.updateOne(
        { _id: order._id },
        { $set: { 'razorpay.razorpayOrderId': rzpOrder.id } }
      );
    } catch (error) {
      await markOrderPaymentFailed(order._id, ORDER_ERRORS.PAYMENT_START_FAILED);
      throw error;
    }
    await syncSessionStoreCredit(req);

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      orderId: order._id,
      orderNumber: order.orderNumber,
      keyId: process.env.RAZORPAY_KEY_ID,
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      customer: {
        name: order.shippingAddress.fullName,
        email: req.session.user.email,
        contact: order.shippingAddress.phone
      }
    });
  } catch (error) {
    console.error('Retry Razorpay Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).json({
      success: false,
      message: ORDER_ERRORS.PAYMENT_START_FAILED
    });
  }
};

export const getUserOrders = async (req, res) => {
  const userId = req.session.user.id;
  const search = (req.query.search || '').trim();
  const status = (req.query.status || '').trim();

  await syncSessionStoreCredit(req);

  const query = { userId };
  if (status && Object.values(ORDER_STATUSES).includes(status)) {
    query.orderStatus = status;
  }
  if (search) {
    const safe = isValidStatusRegex(search);
    query.$or = [
      { orderNumber: { $regex: safe, $options: 'i' } },
      { 'items.productName': { $regex: safe, $options: 'i' } }
    ];
  }

  const rawOrders = await Order.find(query).sort({ createdAt: -1 }).lean();
  const hydrated = await hydrateOrdersWithProducts(rawOrders);
  const orders = hydrated.map(addExpectedDelivery);

  return res.render('user/orders', {
    user: req.session.user,
    orders,
    search,
    status,
    message: res.locals.successMessage,
    error: res.locals.errorMessage
  });
};

export const getUserOrderDetail = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
    return res.redirect('/orders');
  }
  await syncSessionStoreCredit(req);

  const rawOrder = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!rawOrder) {
    req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
    return res.redirect('/orders');
  }

  const [hydratedOrder, payments] = await Promise.all([
    hydrateOrdersWithProducts(rawOrder),
    Payment.find({ orderId: rawOrder._id }).sort({ createdAt: -1 }).lean()
  ]);

  return res.render('user/orderDetail', {
    user: req.session.user,
    order: addExpectedDelivery(hydratedOrder),
    payments,
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
    message: res.locals.successMessage,
    error: res.locals.errorMessage
  });
};

export const cancelUserOrder = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const itemId = req.body.itemId ? String(req.body.itemId).trim() : '';
    const reason = String(req.body.reason || '').trim();

    if (!reason) {
      req.session.errorMessage = 'Please select or enter a cancellation reason.';
      return res.redirect(`/orders/${req.params.orderId}`);
    }

    let updatedWalletBalance = null;
    let refundedAmount = 0;

    await runWithOptionalTransaction(async (session, undoSteps) => {
      const sessionOpt = session ? { session } : {};
      const order = await withSession(
        Order.findOne({ _id: req.params.orderId, userId }),
        session
      );
      if (!order) throw new Error('NOT_FOUND');

      const allowedOrderStatuses = [
        ORDER_STATUSES.PENDING,
        ORDER_STATUSES.CONFIRMED,
        ORDER_STATUSES.PARTIALLY_CANCELLED || 'PARTIALLY_CANCELLED'
      ];
      if (!allowedOrderStatuses.includes(order.orderStatus)) {
        throw new Error('NOT_CANCELABLE');
      }

      const targets = itemId
        ? order.items.filter((i) => String(i._id) === itemId)
        : order.items.filter((i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED');

      if (targets.length === 0) throw new Error('NOT_CANCELABLE');
      if (itemId && ['CANCELLED', 'RETURNED', 'DELIVERED'].includes(targets[0].itemStatus)) {
        throw new Error('NOT_CANCELABLE');
      }

      const isPaid =
        order.paymentStatus === PAYMENT_STATUSES.PAID ||
        order.paymentStatus === PAYMENT_STATUSES.PARTIALLY_REFUNDED ||
        order.paymentMethod === 'WALLET';
      const isUnpaidRazorpay = order.paymentMethod === 'RAZORPAY' && !isPaid;
      if (itemId && isUnpaidRazorpay) throw new Error('ITEM_CANCEL_UNPAID');

      const orderSubtotal = Number(order.pricing?.subtotal || 0);
      const totalCouponDiscount = Number(order.pricing?.discount || 0);
      const alreadyDiscounted = order.items.reduce(
        (sum, i) => sum + Number(i.proratedDiscount || 0),
        0
      );
      let remainingDiscount = Math.max(0, totalCouponDiscount - alreadyDiscounted);

      let activeItemsLeft = order.items.filter(
        (i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED'
      ).length;

      let batchRefund = 0;

      for (const item of targets) {
        if (item.itemStatus === 'CANCELLED') continue;

        let itemCouponShare = 0;
        if (totalCouponDiscount > 0 && orderSubtotal > 0) {
          if (activeItemsLeft === 1) {
            itemCouponShare = Math.min(remainingDiscount, item.lineTotal);
          } else {
            itemCouponShare = Math.round((item.lineTotal / orderSubtotal) * totalCouponDiscount);
            itemCouponShare = Math.min(itemCouponShare, remainingDiscount, item.lineTotal);
          }
        }
        remainingDiscount -= itemCouponShare;

        const itemRefund = Math.max(0, Number(item.lineTotal || 0) - itemCouponShare);

        item.itemStatus = 'CANCELLED';
        item.proratedDiscount = itemCouponShare;
        item.refundAmount = itemRefund;
        item.cancelledAt = new Date();
        item.cancelReason = reason;

        batchRefund += itemRefund;
        activeItemsLeft -= 1;
      }

      const restoredItems = targets.filter((i) => i.stockDeducted && !i.stockRestored);
      await restoreOrderItemsStock(targets, session);
      undoSteps.push(() => {
        restoredItems.forEach((i) => {
          i.stockDeducted = false;
        });
        return deductOrderItemsStock(restoredItems);
      });

      const remainingActive = order.items.filter(
        (i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED'
      );
      const isFullCancel = remainingActive.length === 0;

      const alreadyRefunded = Number(order.refundedAmount || 0);
      let refundDue = 0;
      if (isPaid) {
        const leftToRefund = Math.max(0, roundMoney(getOrderPaidTotal(order) - alreadyRefunded));
        refundDue = isFullCancel ? leftToRefund : Math.min(batchRefund, leftToRefund);
      } else {
        // Nothing collected yet: lower the amount due, then give back any extra store credit
        const creditHeld = Math.max(
          0,
          Number(order.pricing?.storeCreditApplied || 0) - alreadyRefunded
        );
        const amountDue = getChargeableAmount(order);
        if (isFullCancel) {
          refundDue = creditHeld;
          order.pricing.remainingPayable = 0;
        } else {
          refundDue = Math.min(creditHeld, Math.max(0, roundMoney(batchRefund - amountDue)));
          order.pricing.remainingPayable = Math.max(0, roundMoney(amountDue - batchRefund));
        }
      }

      order.orderStatus = isFullCancel
        ? ORDER_STATUSES.CANCELLED
        : ORDER_STATUSES.PARTIALLY_CANCELLED;

      order.cancellation = {
        reason,
        cancelledAt: new Date(),
        cancelledBy: 'user'
      };

      if (isUnpaidRazorpay && order.pricing.couponCode && !order.pricing.couponReleased) {
        await releaseCouponUse({ couponCode: order.pricing.couponCode, userId, session });
        order.pricing.couponReleased = true;
      }

      if (refundDue > 0) {
        const walletEntry = { userId, amount: refundDue, orderId: order._id };
        updatedWalletBalance = await creditWallet({
          ...walletEntry,
          source: 'ORDER_REFUND',
          note: `Refund for order #${order.orderNumber}`,
          session
        });
        undoSteps.push(() =>
          debitWallet({
            ...walletEntry,
            source: 'ORDER_PAYMENT',
            note: `Cancellation not completed for order #${order.orderNumber}`
          })
        );

        order.refundedAmount = roundMoney(alreadyRefunded + refundDue);
        if (isFullCancel) {
          order.paymentStatus = PAYMENT_STATUSES.REFUNDED;
        } else if (isPaid) {
          order.paymentStatus = PAYMENT_STATUSES.PARTIALLY_REFUNDED;
        }
        refundedAmount = refundDue;
      }

      order.statusHistory.push({
        status: order.orderStatus,
        note: itemId
          ? `Item cancelled (${targets[0].productName}, ${targets[0].size}) — ${reason}${refundedAmount > 0 ? ` • ₹${refundedAmount} credited to wallet` : ''}`
          : `Cancelled by customer — ${reason}${refundedAmount > 0 ? ` • ₹${refundedAmount} credited to wallet` : ''}`
      });

      await order.save(sessionOpt);
    });

    if (updatedWalletBalance != null && req.session.user) {
      req.session.user.storeCredit = updatedWalletBalance;
    }

    req.session.successMessage =
      refundedAmount > 0
        ? `Cancelled successfully. ₹${refundedAmount} credited to your wallet.`
        : ORDER_MESSAGES.ORDER_CANCELLED;
    return res.redirect(`/orders/${req.params.orderId}`);
  } catch (error) {
    if (error.message === 'NOT_CANCELABLE') {
      req.session.errorMessage = ORDER_ERRORS.CANCEL_NOT_ALLOWED;
    } else if (error.message === 'ITEM_CANCEL_UNPAID') {
      req.session.errorMessage = ORDER_ERRORS.ITEM_CANCEL_UNPAID;
    } else if (error.message === 'NOT_FOUND') {
      req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
    } else {
      console.error('Cancel Order Error:', error);
      req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    }
    return res.redirect(`/orders/${req.params.orderId}`);
  }
};

export const requestOrderReturn = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const reason = (req.body.reason || '').trim();

    const order = await Order.findOne({ _id: req.params.orderId, userId });
    if (!order) {
      req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
      return res.redirect('/orders');
    }

    if (order.orderStatus !== ORDER_STATUSES.DELIVERED) {
      req.session.errorMessage = ORDER_ERRORS.RETURN_NOT_ELIGIBLE;
      return res.redirect(`/orders/${order._id}`);
    }

    const deliveredEntry = [...(order.statusHistory || [])]
      .reverse()
      .find((h) => h.status === ORDER_STATUSES.DELIVERED);
    const deliveredAt =
      order.deliveredAt ||
      deliveredEntry?.timestamp ||
      deliveredEntry?.createdAt ||
      order.updatedAt;
    const daysSinceDelivery =
      (Date.now() - new Date(deliveredAt).getTime()) / (1000 * 60 * 60 * 24);

    if (daysSinceDelivery > 14) {
      req.session.errorMessage =
        'Return window expired. Returns are only allowed within 14 days of delivery.';
      return res.redirect(`/orders/${order._id}`);
    }

    if (!reason) {
      req.session.errorMessage = ORDER_ERRORS.RETURN_REASON_REQUIRED;
      return res.redirect(`/orders/${order._id}`);
    }

    if (order.returnRequest?.status && order.returnRequest.status !== RETURN_STATUSES.NONE) {
      req.session.errorMessage = ORDER_ERRORS.RETURN_ALREADY_PROCESSED;
      return res.redirect(`/orders/${order._id}`);
    }

    order.returnRequest = {
      status: RETURN_STATUSES.REQUESTED,
      reason,
      adminNote: '',
      pickupStatus: 'PENDING_APPROVAL',
      expectedPickupDate: null,
      pickedUpAt: null,
      refundTransferred: false,
      refundTransferredAt: null,
      requestedAt: new Date(),
      reviewedAt: null
    };
    order.markModified('returnRequest');
    await order.save();

    req.session.successMessage = ORDER_MESSAGES.RETURN_REQUESTED;
    return res.redirect(`/orders/${order._id}`);
  } catch (error) {
    console.error('Return Request Error:', error);
    req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    return res.redirect(`/orders/${req.params.orderId}`);
  }
};

export const downloadOrderInvoice = async (req, res) => {
  const order = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!order) {
    return res.status(HTTP_STATUS.NOT_FOUND).send(ORDER_ERRORS.ORDER_NOT_FOUND);
  }

  const isCod = order.paymentMethod === 'COD';
  const canDownload = isCod
    ? order.orderStatus === ORDER_STATUSES.DELIVERED
    : [
        PAYMENT_STATUSES.PAID,
        PAYMENT_STATUSES.PARTIALLY_REFUNDED,
        PAYMENT_STATUSES.REFUNDED
      ].includes(order.paymentStatus);

  if (!canDownload) {
    req.session.errorMessage = isCod
      ? 'Invoice for COD orders is available only after delivery.'
      : 'Invoice is available once payment is completed.';
    return res.redirect(`/orders/${order._id}`);
  }

  const doc = new PDFDocument({ margin: 48 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="invoice-${order.orderNumber}.pdf"`);
  doc.pipe(res);

  doc.fontSize(20).text('STRIDEX — TAX INVOICE', { underline: true });
  doc.moveDown(0.5);
  doc.fontSize(11).text(`Order ID: ${order.orderNumber}`);
  doc.text(`Date: ${new Date(order.createdAt).toLocaleDateString('en-IN')}`);
  doc.text(`Payment: ${order.paymentMethod} (${order.paymentStatus})`);
  doc.text(`Status: ${order.orderStatus}`);
  doc.moveDown();

  doc.fontSize(12).text('Shipping Address:', { bold: true });
  doc.fontSize(10)
    .text(order.shippingAddress.fullName)
    .text(`${order.shippingAddress.street}, ${order.shippingAddress.city}`)
    .text(`${order.shippingAddress.state} - ${order.shippingAddress.pincode}`)
    .text(`Phone: ${order.shippingAddress.phone}`);
  doc.moveDown();

  order.items.forEach((item) => {
    const statusTag = item.itemStatus === 'CANCELLED' ? ' [CANCELLED]' : '';
    doc.fontSize(10).text(
      `${item.productName} (${item.colorName}, ${item.size}) x${item.quantity}${statusTag} — ₹${item.lineTotal}`
    );
  });

  doc.moveDown();
  const totalSaved =
    order.pricing.totalSaved ??
    (order.pricing.productSavings || 0) + (order.pricing.discount || 0);

  doc.fontSize(11).text(`Cart Total: ₹${order.pricing.subtotal}`);
  doc.text(`Total Saved: -₹${totalSaved}`);
  doc.text(
    `Shipping: ${order.pricing.shippingCharge === 0 ? 'FREE' : `₹${order.pricing.shippingCharge}`}`
  );
  doc.text(`Handling Fee: ₹${order.pricing.handlingFee || 0}`);
  if (Number(order.pricing?.storeCreditApplied || 0) > 0) {
    doc.text(`Store Credit Applied: -₹${order.pricing.storeCreditApplied}`);
  }
  if (Number(order.refundedAmount || 0) > 0) {
    doc.text(`Refunded to Wallet: ₹${order.refundedAmount}`);
  }
  doc.fontSize(13).text(`Total Paid / Payable: ₹${order.pricing.payableAmount}`);

  doc.end();
};