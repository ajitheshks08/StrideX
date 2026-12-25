import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import Cart from '../models/Cart.js';
import Address from '../models/Address.js';
import Product from '../models/Product.js';
import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import User from '../models/User.js';
import { getRazorpayClient, verifyRazorpaySignature } from '../config/razorpay.js';
import {
  HTTP_STATUS,
  ORDER_ERRORS,
  ORDER_MESSAGES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RETURN_STATUSES
} from '../utils/errorConstants.js';

const FREE_SHIPPING_THRESHOLD = 1999;
const STANDARD_SHIPPING_FEE = 99;
const HANDLING_FEE = 29;

const generateOrderNumber = () => {
  const stamp = Date.now().toString().slice(-6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `STX-${stamp}-${rand}`;
};

const isValidStatusRegex = (val) => String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const withSession = (query, session) => (session ? query.session(session) : query);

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
      result = await work(session);
    });
    return result;
  } catch (err) {
    if (!isStandaloneTxError(err)) {
      throw err;
    }
    return work(null);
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
    const coupon = await withSession(
      Coupon.findOne({ code: cleanCode, isActive: true }),
      session
    );
    const isExpired = coupon?.expiresAt && new Date(coupon.expiresAt) < new Date();
    if (!coupon || isExpired) {
      return { error: ORDER_ERRORS.INVALID_COUPON, status: HTTP_STATUS.BAD_REQUEST };
    }
    if (subtotal < (coupon.minOrderAmount || 0)) {
      return {
        error: ORDER_ERRORS.COUPON_MIN_ORDER(coupon.minOrderAmount),
        status: HTTP_STATUS.BAD_REQUEST
      };
    }

    discount =
      coupon.discountType === 'PERCENT'
        ? Math.round((subtotal * coupon.discountValue) / 100)
        : coupon.discountValue;

    if (coupon.maxDiscountAmount != null && coupon.maxDiscountAmount > 0) {
      discount = Math.min(discount, coupon.maxDiscountAmount);
    }
    discount = Math.min(discount, subtotal);
    appliedCouponCode = coupon.code;
  }

  const discountedSubtotal = Math.max(0, subtotal - discount);
  const shippingCharge = discountedSubtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
  const handlingFee = discountedSubtotal > 0 ? HANDLING_FEE : 0;
  const payableAmount = Math.max(0, discountedSubtotal + shippingCharge + handlingFee);
  const totalSaved = productSavings + discount;

  return {
    cart,
    orderItems,
    pricing: {
      regularSubtotal,
      productSavings,
      subtotal,
      discount,
      totalSaved,
      couponCode: appliedCouponCode,
      shippingCharge,
      handlingFee,
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      payableAmount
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

export const getCheckoutPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const couponCode = req.query.coupon || req.session.checkoutCoupon || '';

    const [addresses, resolved, userDoc] = await Promise.all([
      Address.find({ userId }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      resolveCheckoutCartAndPricing(userId, couponCode),
      User.findById(userId).select('name email storeCredit').lean()
    ]);

    if (resolved.error) {
      req.session.errorMessage = resolved.error;
      return res.redirect('/cart');
    }

    const sessionUser = {
      ...req.session.user,
      storeCredit: Number(userDoc?.storeCredit ?? req.session.user.storeCredit ?? 0)
    };

    return res.render('user/checkout', {
      user: sessionUser,
      addresses,
      items: resolved.orderItems,
      pricing: resolved.pricing,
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

export const applyCheckoutCoupon = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const code = (req.body.couponCode || '').trim().toUpperCase();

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
      couponCode
    } = req.body;
    const method = String(paymentMethod || '').toUpperCase();

    if (!['COD', 'RAZORPAY', 'WALLET'].includes(method)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.INVALID_PAYMENT_METHOD
      });
    }

    let shippingAddress = null;

    if (addressMode === 'new') {
      const a = newAddress || {};
      const cleanPhone = String(a.phone || '').replace(/\D/g, '');
      const cleanPin = String(a.pincode || '').trim();
      if (
        !String(a.fullName || '').trim() ||
        !String(a.street || '').trim() ||
        !String(a.city || '').trim() ||
        !String(a.state || '').trim() ||
        !/^\d{6}$/.test(cleanPin) ||
        cleanPhone.length < 10
      ) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          message: ORDER_ERRORS.INVALID_ADDRESS
        });
      }

      let savedDoc = null;
      if (saveToProfile) {
        const existingCount = await Address.countDocuments({ userId });
        savedDoc = await Address.create({
          userId,
          fullName: String(a.fullName).trim(),
          phone: String(a.phone).trim(),
          street: String(a.street).trim(),
          city: String(a.city).trim(),
          state: String(a.state).trim(),
          pincode: cleanPin,
          isDefault: existingCount === 0
        });
      }

      shippingAddress = {
        addressId: savedDoc?._id || null,
        fullName: String(a.fullName).trim(),
        phone: String(a.phone).trim(),
        street: String(a.street).trim(),
        city: String(a.city).trim(),
        state: String(a.state).trim(),
        pincode: cleanPin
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

    const createdOrder = await runWithOptionalTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      const resolved = await resolveCheckoutCartAndPricing(
        userId,
        couponCode || req.session.checkoutCoupon || '',
        session
      );

      if (resolved.error) {
        throw new Error(`VALIDATION:${resolved.error}`);
      }

      const items = resolved.orderItems.map((i) => ({ ...i }));
      const isImmediateReserve = method === 'COD' || method === 'WALLET';

      if (method === 'WALLET') {
        const walletUpdated = await User.findOneAndUpdate(
          { _id: userId, storeCredit: { $gte: resolved.pricing.payableAmount } },
          { $inc: { storeCredit: -resolved.pricing.payableAmount } },
          { returnDocument: 'after', ...sessionOpt }
        );
        if (!walletUpdated) {
          throw new Error('VALIDATION:Insufficient store credit balance for this order.');
        }
        updatedWalletBalance = Number(walletUpdated.storeCredit || 0);
      }

      if (isImmediateReserve) {
        await deductOrderItemsStock(items, session);
      }

      const initialOrderStatus = isImmediateReserve
        ? ORDER_STATUSES.CONFIRMED
        : ORDER_STATUSES.PENDING;

      const [orderDoc] = await Order.create(
        [
          {
            orderNumber: generateOrderNumber(),
            userId,
            items,
            shippingAddress,
            pricing: resolved.pricing,
            paymentMethod: method,
            paymentStatus:
              method === 'WALLET' ? PAYMENT_STATUSES.PAID : PAYMENT_STATUSES.PENDING,
            orderStatus: initialOrderStatus,
            statusHistory: [
              {
                status: ORDER_STATUSES.PENDING,
                note:
                  method === 'COD'
                    ? 'COD order initialized'
                    : method === 'WALLET'
                      ? 'Paid via store credit'
                      : 'Awaiting Razorpay payment'
              },
              ...(isImmediateReserve
                ? [
                    {
                      status: ORDER_STATUSES.CONFIRMED,
                      note: `Confirmed & stock reserved (${method})`
                    }
                  ]
                : [])
            ]
          }
        ],
        sessionOpt
      );

      await Payment.create(
        [
          {
            orderId: orderDoc._id,
            userId,
            method,
            amount: resolved.pricing.payableAmount,
            currency: 'INR',
            status: method === 'WALLET' ? PAYMENT_STATUSES.PAID : 'Created'
          }
        ],
        sessionOpt
      );

      if (isImmediateReserve) {
        await Cart.updateOne({ userId }, { $set: { items: [] } }, sessionOpt);
      }

      return orderDoc;
    });

    delete req.session.checkoutCoupon;
    if (updatedWalletBalance != null && req.session.user) {
      req.session.user.storeCredit = updatedWalletBalance;
    }

    if (method !== 'RAZORPAY') {
      return res.status(HTTP_STATUS.CREATED).json({
        success: true,
        paymentMethod: method,
        orderId: createdOrder._id,
        orderNumber: createdOrder.orderNumber,
        walletBalance: updatedWalletBalance,
        redirectUrl: `/checkout/success/${createdOrder._id}`,
        message: ORDER_MESSAGES.COD_PLACED
      });
    }

    const razorpay = getRazorpayClient();
    const rzpOrder = await razorpay.orders.create({
      amount: Math.round(createdOrder.pricing.payableAmount * 100),
      currency: 'INR',
      receipt: createdOrder.orderNumber,
      notes: { orderId: createdOrder._id.toString(), userId }
    });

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
    const {
      orderId,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: razorpaySignature
    } = req.body;

    const order = await Order.findOne({ _id: orderId, userId });
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    if (
      order.paymentStatus === PAYMENT_STATUSES.PAID &&
      order.razorpay?.razorpayPaymentId === razorpayPaymentId
    ) {
      return res.status(HTTP_STATUS.OK).json({
        success: true,
        orderNumber: order.orderNumber,
        redirectUrl: `/checkout/success/${order._id}`,
        message: ORDER_MESSAGES.RAZORPAY_VERIFIED
      });
    }

    const validSig = verifyRazorpaySignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature
    });

    if (!validSig) {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            paymentStatus: PAYMENT_STATUSES.FAILED,
            'razorpay.lastError': ORDER_ERRORS.PAYMENT_SIGNATURE_INVALID
          }
        }
      );
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        redirectUrl: `/checkout/failed/${order._id}`,
        message: ORDER_ERRORS.PAYMENT_SIGNATURE_INVALID
      });
    }

    const razorpay = getRazorpayClient();
    const gatewayPayment = await razorpay.payments.fetch(razorpayPaymentId);
    const expectedPaise = Math.round(order.pricing.payableAmount * 100);

    if (
      !['captured', 'authorized'].includes(gatewayPayment.status) ||
      gatewayPayment.order_id !== razorpayOrderId ||
      Number(gatewayPayment.amount) !== expectedPaise
    ) {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            paymentStatus: PAYMENT_STATUSES.FAILED,
            'razorpay.lastError': `Gateway status: ${gatewayPayment.status}`
          }
        }
      );
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        redirectUrl: `/checkout/failed/${order._id}`,
        message: ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED
      });
    }

    await runWithOptionalTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      const txOrder = await withSession(Order.findById(order._id), session);
      if (txOrder && txOrder.paymentStatus !== PAYMENT_STATUSES.PAID) {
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

        await Payment.findOneAndUpdate(
          { orderId: txOrder._id, razorpayOrderId },
          {
            $set: {
              status: PAYMENT_STATUSES.PAID,
              razorpayPaymentId,
              verifiedAt: new Date()
            }
          },
          sessionOpt
        );

        await Cart.updateOne({ userId }, { $set: { items: [] } }, sessionOpt);
      }
    });

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      orderNumber: order.orderNumber,
      redirectUrl: `/checkout/success/${order._id}`,
      message: ORDER_MESSAGES.RAZORPAY_VERIFIED
    });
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
    const { orderId, razorpayOrderId, reason } = req.body;

    const order = await Order.findOne({ _id: orderId, userId });
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    if (order.paymentStatus !== PAYMENT_STATUSES.PAID) {
      order.paymentStatus = PAYMENT_STATUSES.FAILED;
      order.razorpay = {
        ...(order.razorpay || {}),
        lastError: reason || ORDER_MESSAGES.PAYMENT_FAILED
      };
      await order.save();

      await Payment.create({
        orderId: order._id,
        userId,
        method: 'RAZORPAY',
        amount: order.pricing.payableAmount,
        status: PAYMENT_STATUSES.FAILED,
        razorpayOrderId: razorpayOrderId || order.razorpay?.razorpayOrderId,
        failureReason: reason || ORDER_MESSAGES.PAYMENT_FAILED
      });
    }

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
  return res.render('user/orderSuccess', { user: req.session.user, order });
};

export const getOrderFailedPage = async (req, res) => {
  const order = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!order) return res.redirect('/orders');
  return res.render('user/orderFailed', {
    user: req.session.user,
    order,
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || ''
  });
};

export const retryRazorpayPayment = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const order = await Order.findOne({ _id: req.params.orderId, userId });

    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json({
        success: false,
        message: ORDER_ERRORS.ORDER_NOT_FOUND
      });
    }

    if (
      order.paymentMethod !== 'RAZORPAY' ||
      order.orderStatus === ORDER_STATUSES.CANCELLED ||
      order.paymentStatus === PAYMENT_STATUSES.PAID
    ) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: ORDER_ERRORS.RETRY_NOT_ALLOWED
      });
    }

    const razorpay = getRazorpayClient();
    const rzpOrder = await razorpay.orders.create({
      amount: Math.round(order.pricing.payableAmount * 100),
      currency: 'INR',
      receipt: `${order.orderNumber}-R${Date.now().toString().slice(-3)}`,
      notes: { orderId: order._id.toString(), retry: 'true' }
    });

    order.razorpay = {
      ...(order.razorpay || {}),
      razorpayOrderId: rzpOrder.id
    };
    order.paymentStatus = PAYMENT_STATUSES.PENDING;
    await order.save();

    await Payment.create({
      orderId: order._id,
      userId,
      method: 'RAZORPAY',
      amount: order.pricing.payableAmount,
      status: 'Created',
      razorpayOrderId: rzpOrder.id
    });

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
      message: ORDER_ERRORS.PAYMENT_VERIFICATION_FAILED
    });
  }
};

export const getUserOrders = async (req, res) => {
  const userId = req.session.user.id;
  const search = (req.query.search || '').trim();
  const status = (req.query.status || '').trim();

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
  const orders = await hydrateOrdersWithProducts(rawOrders);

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
  const rawOrder = await Order.findOne({ _id: req.params.orderId, userId: req.session.user.id }).lean();
  if (!rawOrder) {
    req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
    return res.redirect('/orders');
  }

  const [order, payments] = await Promise.all([
    hydrateOrdersWithProducts(rawOrder),
    Payment.find({ orderId: rawOrder._id }).sort({ createdAt: -1 }).lean()
  ]);

  return res.render('user/orderDetail', {
    user: req.session.user,
    order,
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

    await runWithOptionalTransaction(async (session) => {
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

      if (targets.length === 0) {
        throw new Error('NOT_CANCELABLE');
      }
      if (itemId && ['CANCELLED', 'RETURNED', 'DELIVERED'].includes(targets[0].itemStatus)) {
        throw new Error('NOT_CANCELABLE');
      }

      const orderSubtotal = Number(order.pricing?.subtotal || 0);
      const totalCouponDiscount = Number(order.pricing?.discount || 0);

      const alreadyDiscounted = order.items.reduce(
        (sum, i) => sum + Number(i.proratedDiscount || 0),
        0
      );
      const remainingDiscount = Math.max(0, totalCouponDiscount - alreadyDiscounted);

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
            itemCouponShare = Math.round(
              (item.lineTotal / orderSubtotal) * totalCouponDiscount
            );
            itemCouponShare = Math.min(itemCouponShare, remainingDiscount, item.lineTotal);
          }
        }

        const itemRefund = Math.max(0, Number(item.lineTotal || 0) - itemCouponShare);

        item.itemStatus = 'CANCELLED';
        item.proratedDiscount = itemCouponShare;
        item.refundAmount = itemRefund;
        item.cancelledAt = new Date();
        item.cancelReason = reason;

        batchRefund += itemRefund;
        activeItemsLeft -= 1;
      }

      await restoreOrderItemsStock(targets, session);

      const remainingActive = order.items.filter(
        (i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED'
      );
      const isFullCancel = remainingActive.length === 0;

      if (isFullCancel) {
        const extraFees =
          Number(order.pricing?.shippingCharge || 0) +
          Number(order.pricing?.handlingFee || 0);
        const alreadyRefundedTotal = Number(order.refundedAmount || 0);
        const maxRefundable = Math.max(
          0,
          Number(order.pricing?.payableAmount || 0) - alreadyRefundedTotal
        );
        batchRefund = Math.min(batchRefund + extraFees, maxRefundable);
      }

      order.orderStatus = isFullCancel
        ? ORDER_STATUSES.CANCELLED
        : ORDER_STATUSES.PARTIALLY_CANCELLED || 'PARTIALLY_CANCELLED';

      order.cancellation = {
        reason,
        cancelledAt: new Date(),
        cancelledBy: 'user'
      };

      const isPaidOnlineOrWallet =
        order.paymentStatus === PAYMENT_STATUSES.PAID ||
        order.paymentStatus === 'PARTIALLY_REFUNDED' ||
        order.paymentMethod === 'WALLET';

      if (isPaidOnlineOrWallet && batchRefund > 0) {
        const userDoc = await User.findByIdAndUpdate(
          userId,
          { $inc: { storeCredit: batchRefund } },
          { returnDocument: 'after', ...sessionOpt }
        );
        if (userDoc) {
          updatedWalletBalance = Number(userDoc.storeCredit || 0);
        }

        order.refundedAmount = Number(order.refundedAmount || 0) + batchRefund;
        order.paymentStatus = isFullCancel
          ? PAYMENT_STATUSES.REFUNDED || 'REFUNDED'
          : PAYMENT_STATUSES.PARTIALLY_REFUNDED || 'PARTIALLY_REFUNDED';
        refundedAmount = batchRefund;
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
      requestedAt: new Date(),
      reviewedAt: null
    };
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
    : [PAYMENT_STATUSES.PAID, 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(order.paymentStatus);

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
  if (Number(order.refundedAmount || 0) > 0) {
    doc.text(`Refunded to Wallet: ₹${order.refundedAmount}`);
  }
  doc.fontSize(13).text(`Total Paid / Payable: ₹${order.pricing.payableAmount}`);

  doc.end();
};