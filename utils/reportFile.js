const PAGE_LEFT = 48;
const PAGE_RIGHT = 547;
const PAGE_BOTTOM = 770;
const MAX_PDF_ORDERS = 500;

// The built-in PDF fonts have no rupee sign, so amounts are printed with "Rs."
const formatMoney = (amount) =>
  `Rs. ${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatDate = (date) =>
  new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const drawTable = (doc, startY, { title, columns, rows, emptyText }) => {
  let y = startY;

  const drawHeader = () => {
    doc.rect(PAGE_LEFT, y, PAGE_RIGHT - PAGE_LEFT, 22).fill('#111111');
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF');
    columns.forEach((col) => {
      doc.text(col.label, col.x, y + 7, { width: col.width, align: col.align || 'left' });
    });
    y += 22;
  };

  if (y + 80 > PAGE_BOTTOM) {
    doc.addPage();
    y = PAGE_LEFT;
  }
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#111111').text(title, PAGE_LEFT, y);
  y += 20;
  drawHeader();

  if (rows.length === 0) {
    doc.font('Helvetica').fontSize(9).fillColor('#6B7280').text(emptyText, PAGE_LEFT + 8, y + 8);
    return y + 40;
  }

  rows.forEach((row) => {
    if (y + 20 > PAGE_BOTTOM) {
      doc.addPage();
      y = PAGE_LEFT;
      drawHeader();
    }
    doc.font('Helvetica').fontSize(8.5).fillColor('#111111');
    columns.forEach((col) => {
      doc.text(String(col.value(row) ?? ''), col.x, y + 6, {
        width: col.width,
        height: 10,
        align: col.align || 'left',
        ellipsis: true
      });
    });
    y += 20;
    doc.moveTo(PAGE_LEFT, y).lineTo(PAGE_RIGHT, y).lineWidth(0.5).strokeColor('#E5E7EB').stroke();
  });
  return y + 24;
};

const drawSummary = (doc, y, summary) => {
  const boxes = [
    ['Net sales', formatMoney(summary.net)],
    ['Paid orders', String(summary.orders)],
    ['Units sold', String(summary.units)],
    ['Money received', formatMoney(summary.collected)],
    ['Refunds', formatMoney(summary.refunded)],
    ['Coupon discounts', formatMoney(summary.couponDiscount)]
  ];
  const width = 159;
  boxes.forEach(([label, value], idx) => {
    const x = PAGE_LEFT + (idx % 3) * (width + 11);
    const boxY = y + Math.floor(idx / 3) * 58;
    doc.rect(x, boxY, width, 48).fill(idx === 0 ? '#FEF9C3' : '#F3F4F6');
    doc.font('Helvetica').fontSize(8.5).fillColor('#4B5563').text(label, x + 10, boxY + 9);
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#111111').text(value, x + 10, boxY + 24, {
      width: width - 20
    });
  });
  return y + 134;
};

// Needs a document created with bufferPages: true for the page numbers
export const drawSalesReport = (doc, report) => {
  doc.rect(0, 0, doc.page.width, 92).fill('#111111');
  doc.rect(0, 92, doc.page.width, 4).fill('#FFC700');
  doc.font('Helvetica-Bold').fontSize(24).fillColor('#FFC700').text('STRIDEX', PAGE_LEFT, 32);
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#FFFFFF').text('SALES REPORT', 297, 26, { width: 250, align: 'right' });
  doc.font('Helvetica').fontSize(9).fillColor('#D1D5DB').text(
    `${formatDate(report.from)} to ${formatDate(report.to)}`,
    297,
    52,
    { width: 250, align: 'right' }
  );

  let y = drawSummary(doc, 116, report.summary);

  y = drawTable(doc, y, {
    title: 'Product sales',
    emptyText: 'No products were sold in this period.',
    rows: report.products,
    columns: [
      { label: 'PRODUCT', x: 56, width: 170, value: (r) => r.name },
      { label: 'CATEGORY', x: 232, width: 110, value: (r) => [r.department, r.category].filter(Boolean).join(' - ') },
      { label: 'UNITS', x: 348, width: 40, align: 'right', value: (r) => r.units },
      { label: 'STOCK', x: 394, width: 45, align: 'right', value: (r) => r.stock },
      { label: 'SALES', x: 445, width: 94, align: 'right', value: (r) => formatMoney(r.sales) }
    ]
  });

  y = drawTable(doc, y, {
    title: 'Payment methods',
    emptyText: 'No payments in this period.',
    rows: report.payments,
    columns: [
      { label: 'METHOD', x: 56, width: 200, value: (r) => r.name },
      { label: 'ORDERS', x: 330, width: 60, align: 'right', value: (r) => r.orders },
      { label: 'NET SALES', x: 419, width: 120, align: 'right', value: (r) => formatMoney(r.sales) }
    ]
  });

  const shownOrders = report.orders.slice(0, MAX_PDF_ORDERS);
  y = drawTable(doc, y, {
    title:
      report.orders.length > MAX_PDF_ORDERS
        ? `Orders (latest ${MAX_PDF_ORDERS} of ${report.orders.length}, the CSV file has all)`
        : 'Orders',
    emptyText: 'No paid orders in this period.',
    rows: shownOrders,
    columns: [
      { label: 'ORDER', x: 56, width: 112, value: (r) => r.orderNumber },
      { label: 'DATE', x: 172, width: 62, value: (r) => formatDate(r.createdAt) },
      { label: 'CUSTOMER', x: 238, width: 84, value: (r) => r.customerName },
      { label: 'STATUS', x: 326, width: 72, value: (r) => r.orderStatus },
      { label: 'REFUND', x: 400, width: 62, align: 'right', value: (r) => formatMoney(r.refunded) },
      { label: 'NET', x: 466, width: 73, align: 'right', value: (r) => formatMoney(r.net) }
    ]
  });

  if (y + 30 > PAGE_BOTTOM) {
    doc.addPage();
    y = PAGE_LEFT;
  }
  doc.font('Helvetica').fontSize(8.5).fillColor('#6B7280').text(
    'Net sales = money received minus refunds. Product sales are after coupon discounts and leave out delivery and handling fees.',
    PAGE_LEFT,
    y,
    { width: PAGE_RIGHT - PAGE_LEFT }
  );

  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page += 1) {
    doc.switchToPage(page);
    doc.font('Helvetica').fontSize(8).fillColor('#6B7280').text(
      `Page ${page + 1} of ${count}`,
      PAGE_LEFT,
      780,
      { width: PAGE_RIGHT - PAGE_LEFT, align: 'right', lineBreak: false }
    );
  }
};

// Text starting with = + - @ would run as a formula in Excel, so it gets a leading quote
const toCsvCell = (value) => {
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

const toCsv = (header, rows) =>
  // The first character tells Excel that the file is UTF-8
  `\uFEFF${[header, ...rows].map((row) => row.map(toCsvCell).join(',')).join('\r\n')}\r\n`;

export const getOrdersCsv = (report) =>
  toCsv(
    ['Order', 'Date', 'Customer', 'Email', 'Units', 'Coupon Discount', 'Received', 'Refunded', 'Net Sales', 'Payment Method', 'Payment Status', 'Order Status'],
    report.orders.map((o) => [
      o.orderNumber,
      formatDate(o.createdAt),
      o.customerName,
      o.customerEmail,
      o.units,
      o.couponDiscount,
      o.collected,
      o.refunded,
      o.net,
      o.paymentMethod,
      o.paymentStatus,
      o.orderStatus
    ])
  );

export const getProductsCsv = (report) =>
  toCsv(
    ['Product', 'SKU', 'Department', 'Category', 'Units Sold', 'Product Sales', 'Stock Now'],
    report.products.map((p) => [p.name, p.sku, p.department, p.category, p.units, p.sales, p.stock])
  );
