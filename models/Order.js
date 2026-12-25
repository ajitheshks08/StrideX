import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, required: true },
    productName: { type: String, required: true, trim: true },
    sku: { type: String, default: '', trim: true },
    colorName: { type: String, required: true, trim: true },
    size: { type: String, required: true, trim: true },
    imageUrl: { type: String, default: '/images/default-category.png' },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, max: 5 },
    lineTotal: { type: Number, required: true, min: 0 },
    stockDeducted: { type: Boolean, default: false },
    stockRestored: { type: Boolean, default: false }
  },
  { _id: true }
);

const shippingAddressSnapshotSchema = new mongoose.Schema(
  {
    addressId: { type: mongoose.Schema.Types.ObjectId, ref: 'Address' },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    street: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true },
    pincode: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['Pending', 'Confirmed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'],
      required: true
    },
    note: { type: String, default: '', trim: true },
    changedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: {
      type: [orderItemSchema],
      validate: [(v) => Array.isArray(v) && v.length > 0, 'Order must contain at least one item.']
    },
    shippingAddress: { type: shippingAddressSnapshotSchema, required: true },
    pricing: {
      subtotal: { type: Number, required: true, min: 0 },
      discount: { type: Number, default: 0, min: 0 },
      couponCode: { type: String, default: '', trim: true, uppercase: true },
      shippingCharge: { type: Number, default: 0, min: 0 },
      taxAmount: { type: Number, default: 0, min: 0 },
      payableAmount: { type: Number, required: true, min: 0 }
    },
    paymentMethod: {
      type: String,
      enum: ['COD', 'RAZORPAY'],
      required: true
    },
    paymentStatus: {
      type: String,
      enum: ['Pending', 'Paid', 'Failed', 'Refund Initiated', 'Refunded'],
      default: 'Pending'
    },
    orderStatus: {
      type: String,
      enum: ['Pending', 'Confirmed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'],
      default: 'Pending',
      index: true
    },
    razorpay: {
      razorpayOrderId: { type: String, default: '', index: true },
      razorpayPaymentId: { type: String, default: '' },
      razorpaySignature: { type: String, default: '' },
      lastError: { type: String, default: '' }
    },
    cancellation: {
      reason: { type: String, default: '', trim: true },
      cancelledAt: { type: Date, default: null },
      cancelledBy: { type: String, enum: ['user', 'admin', null], default: null }
    },
    returnRequest: {
      status: {
        type: String,
        enum: ['None', 'Requested', 'Approved', 'Rejected', 'Completed'],
        default: 'None'
      },
      reason: { type: String, default: '', trim: true },
      adminNote: { type: String, default: '', trim: true },
      requestedAt: { type: Date, default: null },
      reviewedAt: { type: Date, default: null }
    },
    statusHistory: { type: [statusHistorySchema], default: [] }
  },
  { timestamps: true }
);

export default mongoose.model('Order', orderSchema);