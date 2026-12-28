import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import { creditWallet } from '../utils/wallet.js';
import { getOrderPaidTotal, isPaymentFailedOrder } from '../utils/orderHelper.js';
import {
  hydrateOrdersWithProducts,
  releaseCouponUse,
  restoreOrderItemsStock
} from './orderController.js';
import { awardReferrerCreditOnDelivery } from './referralController.js';
import {
  HTTP_STATUS,
  ORDER_ERRORS,
  ORDER_MESSAGES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RETURN_STATUSES
} from '../utils/errorConstants.js';

const ALLOWED_TRANSITIONS = {
  [ORDER_STATUSES.PENDING]: [ORDER_STATUSES.CONFIRMED, ORDER_STATUSES.CANCELLED],
  [ORDER_STATUSES.CONFIRMED]: [ORDER_STATUSES.SHIPPED, ORDER_STATUSES.CANCELLED],
  [ORDER_STATUSES.PARTIALLY_CANCELLED]: [ORDER_STATUSES.SHIPPED, ORDER_STATUSES.CANCELLED],
  [ORDER_STATUSES.SHIPPED]: [ORDER_STATUSES.OUT_FOR_DELIVERY],
  [ORDER_STATUSES.OUT_FOR_DELIVERY]: [ORDER_STATUSES.DELIVERED],
  [ORDER_STATUSES.DELIVERED]: [],
  [ORDER_STATUSES.CANCELLED]: []
};

const isUnpaidRazorpayOrder = (order) =>
  order.paymentMethod === 'RAZORPAY' &&
  order.orderStatus === ORDER_STATUSES.PENDING &&
  order.paymentStatus === PAYMENT_STATUSES.PENDING;

// Failed payments lock the order, unpaid Razorpay orders can only be cancelled
const getAllowedTransitions = (order) => {
  if (isPaymentFailedOrder(order)) return [];
  if (isUnpaidRazorpayOrder(order)) return [ORDER_STATUSES.CANCELLED];
  return ALLOWED_TRANSITIONS[order.orderStatus] || [];
};

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    if (!isStandaloneTxError(err)) throw err;
    return work(null);
  } finally {
    await session.endSession();
  }
}

const normalizePaymentStatus = (status = '') =>
  String(status).trim().toLowerCase().replace(/\s+/g, '_');

const isRefundEligibleOrder = (order) => {
  const normalizedStatus = normalizePaymentStatus(order.paymentStatus);
  const eligibleStatuses = new Set([
    normalizePaymentStatus(PAYMENT_STATUSES.PAID),
    normalizePaymentStatus(PAYMENT_STATUSES.PARTIALLY_REFUNDED),
    'paid',
    'partially_refunded'
  ]);
  const method = String(order.paymentMethod || '').toUpperCase();
  return eligibleStatuses.has(normalizedStatus) || method === 'WALLET';
};

async function creditStoreCreditForOrder({
  order,
  session,
  sourceNote,
  allowReturnCredit = false
}) {
  const userId = order.userId?._id || order.userId;
  if (!userId) throw new Error('MISSING_USER_ID');

  // An unpaid order (COD or pending Razorpay) only gets back the store credit used on it
  const payable =
    allowReturnCredit || isRefundEligibleOrder(order)
      ? getOrderPaidTotal(order)
      : Number(order.pricing?.storeCreditApplied || 0);
  const alreadyRefunded = Number(order.refundedAmount || 0);
  const remainingRefund = Math.max(0, Math.round((payable - alreadyRefunded) * 100) / 100);

  if (remainingRefund <= 0) {
    return 0;
  }

  await creditWallet({
    userId,
    amount: remainingRefund,
    source: allowReturnCredit ? 'RETURN_REFUND' : 'ORDER_REFUND',
    note: `${allowReturnCredit ? 'Return refund' : 'Refund'} for order #${order.orderNumber}`,
    orderId: order._id,
    session
  });

  order.refundedAmount = alreadyRefunded + remainingRefund;
  order.paymentStatus = PAYMENT_STATUSES.REFUNDED;
  order.returnRequest.refundTransferred = true;
  order.returnRequest.refundTransferredAt = new Date();
  order.markModified('returnRequest');
  order.statusHistory.push({
    status: order.orderStatus,
    note: `${sourceNote}: ₹${remainingRefund.toLocaleString('en-IN')} credited to store credit`
  });

  return remainingRefund;
}

export const getAdminOrders = async (req, res) => {
  try {
    const search = (req.query.search || '').trim();
    const statusFilter = Object.values(ORDER_STATUSES).includes(req.query.status)
      ? req.query.status
      : 'all';
    const returnFilter = ['Requested', 'Approved', 'Rejected', 'Completed'].includes(
      req.query.returnStatus
    )
      ? req.query.returnStatus
      : 'all';
    const sort = ['newest', 'oldest', 'newest_session'].includes(req.query.sort)
      ? req.query.sort
      : 'newest';
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 10);

    const filter = {};
    if (statusFilter !== 'all') filter.orderStatus = statusFilter;
    if (returnFilter !== 'all') filter['returnRequest.status'] = returnFilter;

    if (search) {
      const safe = escapeRegex(search);
      filter.$or = [
        { orderNumber: { $regex: safe, $options: 'i' } },
        { 'shippingAddress.fullName': { $regex: safe, $options: 'i' } },
        { 'shippingAddress.phone': { $regex: safe, $options: 'i' } },
        { 'items.productName': { $regex: safe, $options: 'i' } }
      ];
    }

    const totalOrders = await Order.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(totalOrders / limit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;

    const sortSpec =
      sort === 'oldest'
        ? { createdAt: 1 }
        : sort === 'newest_session'
          ? { updatedAt: -1, createdAt: -1 }
          : { createdAt: -1 };

    const rawOrders = await Order.find(filter)
      .populate('userId', 'name email')
      .sort(sortSpec)
      .skip(skip)
      .limit(limit)
      .lean();

    const orders = await hydrateOrdersWithProducts(rawOrders);

    return res.render('admin/ordersList', {
      orders,
      search,
      statusFilter,
      returnFilter,
      sort,
      currentPage,
      totalPages,
      totalOrders,
      limit,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Admin Get Orders Error:', error);
    return res.status(HTTP_STATUS.SERVER_ERROR).send(ORDER_ERRORS.ORDER_NOT_FOUND);
  }
};

export const getAdminOrderDetail = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
    return res.redirect('/admin/orders');
  }
  const rawOrder = await Order.findById(req.params.orderId)
    .populate('userId', 'name email phone storeCredit')
    .lean();
  if (!rawOrder) return res.redirect('/admin/orders');

  const [order, payments] = await Promise.all([
    hydrateOrdersWithProducts(rawOrder),
    Payment.find({ orderId: rawOrder._id }).sort({ createdAt: -1 }).lean()
  ]);

  return res.render('admin/orderDetail', {
    order,
    payments,
    allowedTransitions: getAllowedTransitions(order),
    isPaymentFailed: isPaymentFailedOrder(order),
    refundableAmount: Math.max(0, getOrderPaidTotal(order) - Number(order.refundedAmount || 0)),
    adminEmail: req.session.adminEmail || 'admin@stridex.com',
    message: res.locals.successMessage,
    error: res.locals.errorMessage
  });
};

export const updateAdminOrderStatus = async (req, res) => {
  const nextStatus = req.body.status;
  const note = (req.body.note || '').trim();
  let referralCreditAwarded = 0;

  if (nextStatus === ORDER_STATUSES.CANCELLED && !note) {
    req.session.errorMessage = ORDER_ERRORS.CANCEL_REASON_REQUIRED;
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  }

  try {
    await runWithOptionalTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      const order = await withSession(Order.findById(req.params.orderId), session);
      if (!order) throw new Error('NOT_FOUND');

      if (isPaymentFailedOrder(order)) throw new Error('PAYMENT_FAILED_ORDER');
      if (isUnpaidRazorpayOrder(order) && nextStatus !== ORDER_STATUSES.CANCELLED) {
        throw new Error('PAYMENT_PENDING_ORDER');
      }
      if (!getAllowedTransitions(order).includes(nextStatus)) {
        throw new Error(`INVALID_TRANSITION:${order.orderStatus}:${nextStatus}`);
      }

      if (nextStatus === ORDER_STATUSES.CANCELLED) {
        const activeItems = order.items.filter(
          (i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED'
        );
        await restoreOrderItemsStock(activeItems, session);
        activeItems.forEach((i) => {
          i.itemStatus = 'CANCELLED';
          i.cancelledAt = new Date();
          i.cancelReason = note;
        });

        order.cancellation = {
          reason: note,
          cancelledAt: new Date(),
          cancelledBy: 'admin'
        };

        if (
          order.paymentMethod === 'RAZORPAY' &&
          !isRefundEligibleOrder(order) &&
          order.pricing.couponCode &&
          !order.pricing.couponReleased
        ) {
          await releaseCouponUse({
            couponCode: order.pricing.couponCode,
            userId: order.userId,
            session
          });
          order.pricing.couponReleased = true;
        }

        await creditStoreCreditForOrder({
          order,
          session,
          sourceNote: 'Order cancelled by admin'
        });
      }

      if (nextStatus === ORDER_STATUSES.DELIVERED) {
        order.deliveredAt = new Date();
        order.items.forEach((i) => {
          if (i.itemStatus === 'ACTIVE') i.itemStatus = 'DELIVERED';
        });

        // Cash is collected at delivery
        if (order.paymentMethod === 'COD' && order.paymentStatus === PAYMENT_STATUSES.PENDING) {
          order.paymentStatus = PAYMENT_STATUSES.PAID;
          await Payment.updateMany(
            { orderId: order._id, method: 'COD', status: 'Created' },
            { $set: { status: 'Paid', verifiedAt: new Date() } },
            sessionOpt
          );
        }

        referralCreditAwarded = await awardReferrerCreditOnDelivery({
          refereeId: order.userId,
          session
        });
        if (referralCreditAwarded > 0) {
          order.statusHistory.push({
            status: ORDER_STATUSES.DELIVERED,
            note: `Referral reward credited: ₹${referralCreditAwarded} to referrer store credit`
          });
        }
      }

      order.orderStatus = nextStatus;
      order.statusHistory.push({
        status: nextStatus,
        note: note || `Updated by admin to ${nextStatus}`,
        reason: note
      });
      await order.save(sessionOpt);
    });

    req.session.successMessage =
      referralCreditAwarded > 0
        ? `Order status updated to ${nextStatus}. ₹${referralCreditAwarded} referral store credit awarded to referrer.`
        : `Order status updated to ${nextStatus}.`;
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } catch (error) {
    if (String(error.message).startsWith('INVALID_TRANSITION:')) {
      const [, from, to] = error.message.split(':');
      req.session.errorMessage = ORDER_ERRORS.INVALID_STATUS_TRANSITION(from, to);
    } else if (error.message === 'PAYMENT_FAILED_ORDER') {
      req.session.errorMessage = ORDER_ERRORS.STATUS_PAYMENT_FAILED;
    } else if (error.message === 'PAYMENT_PENDING_ORDER') {
      req.session.errorMessage = ORDER_ERRORS.STATUS_PAYMENT_PENDING;
    } else if (error.message === 'NOT_FOUND') {
      req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
    } else {
      console.error('Update Order Status Error:', error);
      req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    }
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  }
};

// PATCH /admin/orders/:orderId/return-review
// Actions: APPROVED | REJECTED | COMPLETED (pickup done, no refund yet) | TRANSFER_CREDIT
export const reviewOrderReturn = async (req, res) => {
  const action = req.body.action;
  const adminNote = (req.body.adminNote || '').trim();

  if (!['APPROVED', 'REJECTED', 'COMPLETED', 'TRANSFER_CREDIT'].includes(action)) {
    req.session.errorMessage = ORDER_ERRORS.INVALID_RETURN_ACTION;
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  }

  if (action === 'REJECTED' && !adminNote) {
    req.session.errorMessage = 'Please enter a rejection reason / admin note.';
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  }

  try {
    let creditedAmount = 0;

    await runWithOptionalTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      const order = await withSession(Order.findById(req.params.orderId), session);
      if (!order) throw new Error('NOT_FOUND');

      if (!order.returnRequest) {
        order.returnRequest = {};
      }

      const currentReturnStatus = order.returnRequest.status || RETURN_STATUSES.NONE;

      if (action === 'APPROVED') {
        if (currentReturnStatus !== RETURN_STATUSES.REQUESTED) {
          throw new Error('INVALID_RETURN_FLOW');
        }
        const expectedPickup = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
        order.returnRequest.status = RETURN_STATUSES.APPROVED;
        order.returnRequest.expectedPickupDate = expectedPickup;
        order.returnRequest.pickupStatus = 'SCHEDULED';
      } else if (action === 'REJECTED') {
        if (
          currentReturnStatus === RETURN_STATUSES.NONE ||
          order.returnRequest.refundTransferred
        ) {
          throw new Error('INVALID_RETURN_FLOW');
        }
        order.returnRequest.status = RETURN_STATUSES.REJECTED;
        order.returnRequest.pickupStatus = 'REJECTED';
      } else if (action === 'COMPLETED') {
        if (currentReturnStatus !== RETURN_STATUSES.APPROVED) {
          throw new Error('MUST_APPROVE_FIRST');
        }

        const returnableItems = order.items.filter(
          (i) => i.itemStatus !== 'CANCELLED' && i.itemStatus !== 'RETURNED'
        );
        await restoreOrderItemsStock(returnableItems, session);
        returnableItems.forEach((i) => {
          i.itemStatus = 'RETURNED';
        });

        order.returnRequest.status = RETURN_STATUSES.COMPLETED;
        order.returnRequest.pickupStatus = 'PICKED_UP';
        order.returnRequest.pickedUpAt = new Date();
        order.returnRequest.refundTransferred = false;
      } else if (action === 'TRANSFER_CREDIT') {
        if (currentReturnStatus !== RETURN_STATUSES.COMPLETED) {
          throw new Error('PICKUP_REQUIRED_FIRST');
        }
        if (order.returnRequest.refundTransferred) {
          throw new Error('ALREADY_TRANSFERRED');
        }

        creditedAmount = await creditStoreCreditForOrder({
          order,
          session,
          sourceNote: 'Return pickup verified & transferred by admin',
          allowReturnCredit: true
        });
      }

      if (adminNote) {
        order.returnRequest.adminNote = adminNote;
      }
      order.returnRequest.reviewedAt = new Date();
      order.markModified('returnRequest');

      if (action !== 'TRANSFER_CREDIT' || creditedAmount > 0) {
        order.statusHistory.push({
          status: order.orderStatus,
          note:
            action === 'TRANSFER_CREDIT'
              ? `Store credit transferred (₹${creditedAmount.toLocaleString('en-IN')})${adminNote ? ` — ${adminNote}` : ''}`
              : `Return ${action.toLowerCase()} by admin${adminNote ? ` — ${adminNote}` : ''}`
        });
      }

      await order.save(sessionOpt);
    });

    if (action === 'TRANSFER_CREDIT') {
      if (creditedAmount > 0) {
        req.session.successMessage = `₹${creditedAmount.toLocaleString('en-IN')} transferred to customer store credit.`;
      } else {
        req.session.errorMessage =
          'Transferable refund amount was ₹0. Check order.pricing.payableAmount and refundedAmount.';
      }
    } else if (action === 'COMPLETED') {
      req.session.successMessage =
        'Return pickup marked completed. Click Transfer to Store Credit to issue refund.';
    } else {
      req.session.successMessage = ORDER_MESSAGES.RETURN_REVIEWED(action);
    }
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } catch (error) {
    if (error.message === 'MUST_APPROVE_FIRST') {
      req.session.errorMessage = 'Approve the return request before marking pickup completed.';
    } else if (error.message === 'PICKUP_REQUIRED_FIRST') {
      req.session.errorMessage = 'Complete return pickup before transferring store credit.';
    } else if (error.message === 'ALREADY_TRANSFERRED') {
      req.session.errorMessage = 'Store credit has already been transferred for this return.';
    } else if (error.message === 'INVALID_RETURN_FLOW') {
      req.session.errorMessage = 'Return request is not in a valid state for this action.';
    } else if (error.message === 'NOT_FOUND') {
      req.session.errorMessage = ORDER_ERRORS.ORDER_NOT_FOUND;
    } else {
      console.error('Review Return Error:', error);
      req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    }
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  }
};