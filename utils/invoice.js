import { getOrderPaidTotal } from './orderHelper.js';

const PAGE_LEFT = 48;
const PAGE_RIGHT = 547;
const PAGE_BOTTOM = 770;
const COLUMNS = {
  item: { x: 58, width: 205 },
  qty: { x: 268, width: 30, align: 'center' },
  mrp: { x: 303, width: 70, align: 'right' },
  price: { x: 378, width: 70, align: 'right' },
  amount: { x: 453, width: 84, align: 'right' }
};

// The built-in PDF fonts have no rupee sign, so amounts are printed with "Rs."
const formatMoney = (amount) =>
  `Rs. ${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatDate = (date) =>
  new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const drawTableHeader = (doc, y) => {
  doc.rect(PAGE_LEFT, y, PAGE_RIGHT - PAGE_LEFT, 24).fill('#111111');
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF');
  const labels = { item: 'ITEM', qty: 'QTY', mrp: 'MRP', price: 'PRICE', amount: 'AMOUNT' };
  Object.entries(COLUMNS).forEach(([key, col]) => {
    doc.text(labels[key], col.x, y + 8, { width: col.width, align: col.align || 'left' });
  });
  return y + 24;
};

const drawInfoBlock = (doc, { title, lines, x, y, width }) => {
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#6B7280').text(title, x, y, { width });
  doc.font('Helvetica').fontSize(10).fillColor('#111111');
  lines.filter(Boolean).forEach((line) => {
    doc.text(line, x, doc.y + 3, { width });
  });
  return doc.y;
};

const getSummaryRows = (order) => {
  const pricing = order.pricing || {};
  const storeCredit = Number(pricing.storeCreditApplied || 0);
  const refunded = Number(order.refundedAmount || 0);
  const subtotal = Number(pricing.subtotal || 0);
  const regularTotal = Number(pricing.regularSubtotal || 0) || subtotal;
  const paidTotal = getOrderPaidTotal(order);
  const cancelledBeforePayment = Math.max(0, Number(pricing.payableAmount || 0) - paidTotal);
  const otherPayment = Math.max(0, paidTotal - storeCredit);
  const methodLabel = { COD: 'Paid by cash', RAZORPAY: 'Paid by Razorpay' }[order.paymentMethod];

  const rows = [['Total MRP', formatMoney(regularTotal)]];
  if (regularTotal > subtotal) {
    rows.push(['Item savings', `- ${formatMoney(regularTotal - subtotal)}`]);
  }
  rows.push(['Item subtotal', formatMoney(subtotal)]);
  if (Number(pricing.discount || 0) > 0) {
    const code = pricing.couponCode ? ` (${pricing.couponCode})` : '';
    rows.push([`Coupon discount${code}`, `- ${formatMoney(pricing.discount)}`]);
  }
  rows.push([
    'Delivery charge',
    Number(pricing.shippingCharge || 0) === 0 ? 'FREE' : formatMoney(pricing.shippingCharge)
  ]);
  rows.push(['Handling fee', formatMoney(pricing.handlingFee)]);
  rows.push(['Order total', formatMoney(pricing.payableAmount), true]);

  if (cancelledBeforePayment > 0) {
    rows.push(['Cancelled before payment', `- ${formatMoney(cancelledBeforePayment)}`]);
  }
  if (storeCredit > 0) rows.push(['Paid by store credit', formatMoney(storeCredit)]);
  if (methodLabel && otherPayment > 0) rows.push([methodLabel, formatMoney(otherPayment)]);
  if (refunded > 0) rows.push(['Refunded', `- ${formatMoney(refunded)}`]);
  rows.push(['Net amount paid', formatMoney(Math.max(0, paidTotal - refunded)), true]);
  return rows;
};

export const drawOrderInvoice = (doc, order) => {
  const address = order.shippingAddress;

  // Header
  doc.rect(0, 0, doc.page.width, 92).fill('#111111');
  doc.rect(0, 92, doc.page.width, 4).fill('#FFC700');
  doc.font('Helvetica-Bold').fontSize(24).fillColor('#FFC700').text('STRIDEX', PAGE_LEFT, 28);
  doc.font('Helvetica').fontSize(9).fillColor('#D1D5DB').text('support@stridex.in', PAGE_LEFT, 58);
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#FFFFFF').text('INVOICE', 347, 28, { width: 200, align: 'right' });
  doc.font('Helvetica').fontSize(9).fillColor('#D1D5DB').text(`INV-${order.orderNumber}`, 347, 54, { width: 200, align: 'right' });

  // Address and order details
  const addressEnd = drawInfoBlock(doc, {
    title: 'BILLED AND DELIVERED TO',
    lines: [
      address.fullName,
      address.street,
      `${address.city}, ${address.state} - ${address.pincode}`,
      `Phone: ${address.phone}`
    ],
    x: PAGE_LEFT,
    y: 118,
    width: 235
  });
  const detailsEnd = drawInfoBlock(doc, {
    title: 'ORDER DETAILS',
    lines: [
      `Order: #${order.orderNumber}`,
      `Order date: ${formatDate(order.createdAt)}`,
      order.deliveredAt ? `Delivered on: ${formatDate(order.deliveredAt)}` : '',
      `Order status: ${order.orderStatus}`,
      `Payment: ${order.paymentMethod} (${order.paymentStatus})`,
      order.razorpay?.razorpayPaymentId ? `Payment ID: ${order.razorpay.razorpayPaymentId}` : ''
    ],
    x: 312,
    y: 118,
    width: 235
  });

  // Items
  let y = drawTableHeader(doc, Math.max(addressEnd, detailsEnd) + 22);
  order.items.forEach((item) => {
    const isClosed = ['CANCELLED', 'RETURNED'].includes(item.itemStatus);
    const details = [item.colorName, `Size ${item.size}`, item.sku ? `SKU ${item.sku}` : '']
      .filter(Boolean)
      .join(' | ');

    doc.font('Helvetica-Bold').fontSize(10);
    const nameHeight = doc.heightOfString(item.productName, { width: COLUMNS.item.width });
    doc.font('Helvetica').fontSize(8.5);
    const detailsHeight = doc.heightOfString(details, { width: COLUMNS.item.width });
    const rowHeight = nameHeight + detailsHeight + (isClosed ? 13 : 0) + 20;

    if (y + rowHeight > PAGE_BOTTOM) {
      doc.addPage();
      y = drawTableHeader(doc, PAGE_LEFT);
    }

    doc.font('Helvetica-Bold').fontSize(10).fillColor(isClosed ? '#6B7280' : '#111111');
    doc.text(item.productName, COLUMNS.item.x, y + 9, { width: COLUMNS.item.width });
    doc.font('Helvetica').fontSize(8.5).fillColor('#6B7280');
    doc.text(details, COLUMNS.item.x, y + 11 + nameHeight, { width: COLUMNS.item.width });
    if (isClosed) {
      doc.font('Helvetica-Bold').fillColor('#B91C1C');
      doc.text(item.itemStatus, COLUMNS.item.x, y + 13 + nameHeight + detailsHeight);
    }

    doc.font('Helvetica').fontSize(9.5).fillColor(isClosed ? '#6B7280' : '#111111');
    const values = {
      qty: String(item.quantity),
      mrp: formatMoney(item.regularPrice || item.unitPrice),
      price: formatMoney(item.unitPrice),
      amount: formatMoney(item.lineTotal)
    };
    Object.entries(values).forEach(([key, value]) => {
      const col = COLUMNS[key];
      doc.text(value, col.x, y + 10, { width: col.width, align: col.align });
    });

    y += rowHeight;
    doc.moveTo(PAGE_LEFT, y).lineTo(PAGE_RIGHT, y).lineWidth(0.7).strokeColor('#E5E7EB').stroke();
  });

  // Price breakdown
  const rows = getSummaryRows(order);
  y += 14;
  if (y + rows.length * 20 + 50 > PAGE_BOTTOM) {
    doc.addPage();
    y = PAGE_LEFT;
  }
  rows.forEach(([label, value, isTotal]) => {
    if (isTotal) doc.rect(302, y - 5, PAGE_RIGHT - 302, 20).fill('#FEF9C3');
    doc.font(isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#111111');
    doc.text(label, 312, y, { width: 135 });
    doc.text(value, 447, y, { width: 90, align: 'right' });
    y += 20;
  });

  doc.font('Helvetica').fontSize(8.5).fillColor('#6B7280').text(
    'Prices include all taxes. This is a computer-generated invoice and needs no signature.',
    PAGE_LEFT,
    y + 16,
    { width: PAGE_RIGHT - PAGE_LEFT, align: 'center' }
  );
};
