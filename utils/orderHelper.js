import { ORDER_STATUSES, PAYMENT_STATUSES, RETURN_STATUSES } from './errorConstants.js';

export const RETURN_WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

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

export const isPaymentFailedOrder = (order) =>
  order.orderStatus === ORDER_STATUSES.PENDING && order.paymentStatus === PAYMENT_STATUSES.FAILED;

export const canRetryPayment = (order) =>
  order.paymentMethod === 'RAZORPAY' &&
  order.orderStatus === ORDER_STATUSES.PENDING &&
  [PAYMENT_STATUSES.PENDING, PAYMENT_STATUSES.FAILED].includes(order.paymentStatus);

// The return window always counts from the delivery date, never from the last update
export const getReturnWindow = (order) => {
  if (order.orderStatus !== ORDER_STATUSES.DELIVERED) {
    return { deliveredAt: null, returnBy: null, isOpen: false };
  }
  const deliveredEntry = (order.statusHistory || []).find(
    (h) => h.status === ORDER_STATUSES.DELIVERED
  );
  const deliveredAt = new Date(order.deliveredAt || deliveredEntry?.changedAt || order.createdAt);
  const returnBy = new Date(deliveredAt.getTime() + RETURN_WINDOW_DAYS * DAY_MS);
  return { deliveredAt, returnBy, isOpen: Date.now() <= returnBy.getTime() };
};

export const canRequestReturn = (order) =>
  getReturnWindow(order).isOpen &&
  (order.returnRequest?.status || RETURN_STATUSES.NONE) === RETURN_STATUSES.NONE;
