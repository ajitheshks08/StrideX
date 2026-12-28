import Order from '../models/Order.js';
import Product from '../models/Product.js';
import { ORDER_STATUSES } from './errorConstants.js';
import { getOrderPaidTotal, isPaymentFailedOrder } from './orderHelper.js';

export const REPORT_RANGES = {
  today: 'Today',
  week: 'Last 7 days',
  month: 'Last 30 days',
  year: 'Last 12 months',
  custom: 'Custom dates'
};
export const LOW_STOCK_LIMIT = 5;

const DEFAULT_RANGE = 'month';
const MAX_DAILY_BARS = 62;
const MAX_REPORT_YEARS = 5;
const PAID_STATUSES = ['PAID', 'REFUND_INITIATED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

const roundMoney = (amount) => Math.round(Number(amount || 0) * 100) / 100;

const toKey = (status) => String(status || '').toUpperCase().replace(/ /g, '_');

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const endOfDay = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

// "2026-12-29" in local time, also the value used by <input type="date">
export const toDateInput = (date) => {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

const parseDateInput = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === 'string' ? value : '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return toDateInput(date) === value ? date : null;
};

const getPresetRange = (range) => {
  const now = new Date();
  const from = startOfDay(now);
  if (range === 'week') from.setDate(from.getDate() - 6);
  if (range === 'month') from.setDate(from.getDate() - 29);
  if (range === 'year') from.setFullYear(from.getFullYear() - 1, from.getMonth(), from.getDate() + 1);
  return { range, from, to: endOfDay(now), error: null };
};

export const getReportRange = (query = {}) => {
  const range = Object.hasOwn(REPORT_RANGES, query.range) ? query.range : DEFAULT_RANGE;
  if (range !== 'custom') return getPresetRange(range);

  const from = parseDateInput(query.from);
  const to = parseDateInput(query.to);
  const fail = (error) => ({ ...getPresetRange(DEFAULT_RANGE), error });
  if (!from || !to) return fail('Choose a valid start and end date.');
  if (from > to) return fail('The start date must be before the end date.');

  const latestEnd = new Date(from);
  latestEnd.setFullYear(latestEnd.getFullYear() + MAX_REPORT_YEARS);
  if (to > latestEnd) return fail(`Choose a range of up to ${MAX_REPORT_YEARS} years.`);
  return { range, from, to: endOfDay(to), error: null };
};

// Money has been received: paid online or by wallet, or cash collected at delivery
export const isSaleOrder = (order) =>
  PAID_STATUSES.includes(toKey(order.paymentStatus)) ||
  order.orderStatus === ORDER_STATUSES.DELIVERED;

export const getOrderMoney = (order) => {
  const collected = getOrderPaidTotal(order);
  const refunded = Math.min(collected, Number(order.refundedAmount || 0));
  return { collected, refunded, net: roundMoney(collected - refunded) };
};

// Price paid for an item after its share of the coupon, 0 if cancelled or returned
export const getItemSales = (order, item) => {
  if (['CANCELLED', 'RETURNED'].includes(item.itemStatus)) return { units: 0, sales: 0 };
  const subtotal = Number(order.pricing?.subtotal || 0);
  const discount = Number(order.pricing?.discount || 0);
  const couponShare = subtotal > 0 ? (item.lineTotal / subtotal) * discount : 0;
  return { units: item.quantity, sales: Math.max(0, item.lineTotal - couponShare) };
};

const getLiveVariants = (product) => (product.variants || []).filter((v) => !v.isDeleted);

export const getProductStock = (product) =>
  getLiveVariants(product).reduce(
    (sum, v) => sum + (v.sizes || []).reduce((s, size) => s + (size.stock || 0), 0),
    0
  );

const createBuckets = (from, to) => {
  const isDaily = (to - from) / (24 * 60 * 60 * 1000) <= MAX_DAILY_BARS;
  const getKey = (date) => (isDaily ? toDateInput(date) : toDateInput(date).slice(0, 7));
  const format = isDaily
    ? { day: 'numeric', month: 'short' }
    : { month: 'short', year: 'numeric' };

  const buckets = new Map();
  const cursor = isDaily ? startOfDay(from) : new Date(from.getFullYear(), from.getMonth(), 1);
  while (cursor <= to) {
    buckets.set(getKey(cursor), { label: cursor.toLocaleDateString('en-IN', format), orders: 0, net: 0 });
    if (isDaily) cursor.setDate(cursor.getDate() + 1);
    else cursor.setMonth(cursor.getMonth() + 1);
  }
  return { isDaily, getKey, buckets };
};

const addTo = (map, key, values) => {
  const row = map.get(key) || { name: key, orders: 0, units: 0, sales: 0 };
  Object.entries(values).forEach(([field, value]) => {
    row[field] += value;
  });
  map.set(key, row);
};

const sortRows = (map) =>
  [...map.values()]
    .map((row) => ({ ...row, sales: roundMoney(row.sales) }))
    .sort((a, b) => b.sales - a.sales || b.units - a.units);

// Sales are counted on the date the order was placed
export const buildSalesReport = async ({ from, to }) => {
  const orders = await Order.find({ createdAt: { $gte: from, $lte: to } })
    .sort({ createdAt: -1 })
    .populate('userId', 'name email')
    .lean();
  const saleOrders = orders.filter(isSaleOrder);

  const productIds = [...new Set(saleOrders.flatMap((o) => o.items.map((i) => String(i.productId))))];
  const products = await Product.find({ _id: { $in: productIds } })
    .select('name sku department category variants')
    .lean();
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const { isDaily, getKey, buckets } = createBuckets(from, to);
  const summary = { orders: 0, units: 0, collected: 0, refunded: 0, net: 0, couponDiscount: 0 };
  const productRows = new Map();
  const categoryRows = new Map();
  const paymentRows = new Map();
  const statusRows = new Map();

  orders.forEach((order) => {
    const status = isPaymentFailedOrder(order) ? 'Payment Failed' : order.orderStatus;
    addTo(statusRows, status, { orders: 1 });
  });

  saleOrders.forEach((order) => {
    const money = getOrderMoney(order);
    summary.orders += 1;
    summary.collected += money.collected;
    summary.refunded += money.refunded;
    summary.net += money.net;
    summary.couponDiscount += Number(order.pricing?.discount || 0);

    const bucket = buckets.get(getKey(new Date(order.createdAt)));
    if (bucket) {
      bucket.orders += 1;
      bucket.net = roundMoney(bucket.net + money.net);
    }
    addTo(paymentRows, order.paymentMethod, { orders: 1, sales: money.net });

    order.items.forEach((item) => {
      const { units, sales } = getItemSales(order, item);
      if (units === 0) return;
      const product = productMap.get(String(item.productId));
      const key = String(item.productId);
      summary.units += units;

      if (!productRows.has(key)) {
        productRows.set(key, {
          productId: key,
          name: product?.name || item.productName,
          sku: product?.sku || '',
          department: product?.department || '',
          category: product?.category || '',
          stock: product ? getProductStock(product) : 0,
          units: 0,
          sales: 0
        });
      }
      addTo(productRows, key, { units, sales });
      const categoryName = product ? `${product.department} - ${product.category}` : 'Other';
      addTo(categoryRows, categoryName, { units, sales });
    });
  });

  ['collected', 'refunded', 'net', 'couponDiscount'].forEach((field) => {
    summary[field] = roundMoney(summary[field]);
  });
  summary.averageOrder = summary.orders ? roundMoney(summary.net / summary.orders) : 0;

  return {
    from,
    to,
    summary,
    isDaily,
    timeline: [...buckets.values()],
    products: sortRows(productRows),
    categories: sortRows(categoryRows),
    payments: sortRows(paymentRows),
    statuses: [...statusRows.values()].sort((a, b) => b.orders - a.orders),
    orders: saleOrders.map((order) => ({
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      customerName: order.userId?.name || order.shippingAddress?.fullName || '',
      customerEmail: order.userId?.email || '',
      units: order.items.reduce((sum, item) => sum + getItemSales(order, item).units, 0),
      couponDiscount: Number(order.pricing?.discount || 0),
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      orderStatus: order.orderStatus,
      ...getOrderMoney(order)
    }))
  };
};

// Total received from all orders so far, after refunds
export const getAllTimeSales = async () => {
  const orders = await Order.find()
    .select('pricing paymentStatus orderStatus refundedAmount')
    .lean();
  return roundMoney(
    orders.filter(isSaleOrder).reduce((sum, order) => sum + getOrderMoney(order).net, 0)
  );
};

// Sizes of published products that are sold out or almost sold out
export const getLowStockItems = async () => {
  const products = await Product.find({ isDeleted: false, isListed: true })
    .select('name variants')
    .lean();
  return products
    .flatMap((product) =>
      getLiveVariants(product)
        .filter((v) => v.isListed && !v.isDraft)
        .flatMap((v) =>
          (v.sizes || [])
            .filter((size) => (size.stock || 0) < LOW_STOCK_LIMIT)
            .map((size) => ({
              productId: product._id,
              name: product.name,
              colorName: v.colorName,
              size: size.size,
              stock: size.stock || 0
            }))
        )
    )
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
};
