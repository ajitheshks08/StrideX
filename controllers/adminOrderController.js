import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Payment from '../models/Payment.js';
import { restoreOrderItemsStock } from './orderController.js';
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
  [ORDER_STATUSES.SHIPPED]: [ORDER_STATUSES.OUT_FOR_DELIVERY],
  [ORDER_STATUSES.OUT_FOR_DELIVERY]: [ORDER_STATUSES.DELIVERED],
  [ORDER_STATUSES.DELIVERED]: [],
  [ORDER_STATUSES.CANCELLED]: []
};

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /admin/orders (Newest first, search, filter, sort, paginate)
export const getAdminOrders = async (req, res) => {
  try {
    const search = (req.query.search || '').trim();
    const statusFilter = Object.values(ORDER_STATUSES).includes(req.query.status)
      ? req.query.status
      : 'all';
    const returnFilter = ['Requested', 'Approved', 'Rejected', 'Completed'].includes(req.query.returnStatus)
      ? req.query.returnStatus
      : 'all';
    const sort = req.query.sort === 'oldest' ? 'oldest' : 'newest';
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
        { 'shippingAddress.phone': { $regex: safe, $options: 'i' } }
      ];
    }

    const totalOrders = await Order.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(totalOrders / limit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;

    const orders = await Order.find(filter)
      .populate('userId', 'name email')
      .sort({ createdAt: sort === 'oldest' ? 1 : -1 })
      .skip(skip)
      .limit(limit)
      .lean();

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

// GET /admin/orders/:orderId
export const getAdminOrderDetail = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
    return res.redirect('/admin/orders');
  }
  const order = await Order.findById(req.params.orderId).populate('userId', 'name email phone').lean();
  if (!order) return res.redirect('/admin/orders');

  const payments = await Payment.find({ orderId: order._id }).sort({ createdAt: -1 }).lean();
  return res.render('admin/orderDetail', {
    order,
    payments,
    allowedTransitions: ALLOWED_TRANSITIONS[order.orderStatus] || [],
    adminEmail: req.session.adminEmail || 'admin@stridex.com',
    message: res.locals.successMessage,
    error: res.locals.errorMessage
  });
};

// PATCH /admin/orders/:orderId/status
export const updateAdminOrderStatus = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const nextStatus = req.body.status;

    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.orderId).session(session);
      if (!order) throw new Error('NOT_FOUND');

      const allowed = ALLOWED_TRANSITIONS[order.orderStatus] || [];
      if (!allowed.includes(nextStatus)) {
        throw new Error(`INVALID_TRANSITION:${order.orderStatus}:${nextStatus}`);
      }

      if (nextStatus === ORDER_STATUSES.CANCELLED) {
        await restoreOrderItemsStock(order.items, session);
        order.cancellation = {
          reason: (req.body.note || '').trim() || 'Cancelled by administrator',
          cancelledAt: new Date(),
          cancelledBy: 'admin'
        };
        if (order.paymentStatus === PAYMENT_STATUSES.PAID) {
          order.paymentStatus = PAYMENT_STATUSES.REFUND_INITIATED;
        }
      }

      order.orderStatus = nextStatus;
      order.statusHistory.push({
        status: nextStatus,
        note: (req.body.note || '').trim() || `Updated by admin to ${nextStatus}`
      });
      await order.save({ session });
    });

    req.session.successMessage = `Order status updated to ${nextStatus}.`;
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } catch (error) {
    if (String(error.message).startsWith('INVALID_TRANSITION:')) {
      const [, from, to] = error.message.split(':');
      req.session.errorMessage = ORDER_ERRORS.INVALID_STATUS_TRANSITION(from, to);
    } else {
      req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    }
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } finally {
    await session.endSession();
  }
};

// PATCH /admin/orders/:orderId/return-review
export const reviewOrderReturn = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const action = req.body.action; // 'APPROVED' | 'REJECTED' | 'COMPLETED'
    const adminNote = (req.body.adminNote || '').trim();

    if (!['APPROVED', 'REJECTED', 'COMPLETED'].includes(action)) {
      req.session.errorMessage = ORDER_ERRORS.INVALID_RETURN_ACTION;
      return res.redirect(`/admin/orders/${req.params.orderId}`);
    }

    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.orderId).session(session);
      if (!order) throw new Error('NOT_FOUND');

      if (action === 'APPROVED') {
        order.returnRequest.status = RETURN_STATUSES.APPROVED;
      } else if (action === 'REJECTED') {
        order.returnRequest.status = RETURN_STATUSES.REJECTED;
      } else if (action === 'COMPLETED') {
        await restoreOrderItemsStock(order.items, session);
        order.returnRequest.status = RETURN_STATUSES.COMPLETED;
        if (order.paymentStatus === PAYMENT_STATUSES.PAID) {
          order.paymentStatus = PAYMENT_STATUSES.REFUNDED;
        }
      }

      order.returnRequest.adminNote = adminNote;
      order.returnRequest.reviewedAt = new Date();
      await order.save({ session });
    });

    req.session.successMessage = ORDER_MESSAGES.RETURN_REVIEWED(action);
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } catch (error) {
    console.error('Review Return Error:', error);
    req.session.errorMessage = ORDER_ERRORS.ORDER_CREATION_FAILED;
    return res.redirect(`/admin/orders/${req.params.orderId}`);
  } finally {
    await session.endSession();
  }
};