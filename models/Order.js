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
    regularPrice: { type: Number, default: 0, min: 0 },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, max: 5 },
    lineTotal: { type: Number, required: true, min: 0 },
    itemSavings: { type: Number, default: 0, min: 0 },
    itemStatus: {
      type: String,
      enum: ['ACTIVE', 'CANCELLED', 'RETURNED', 'DELIVERED'],
      default: 'ACTIVE'
    },
    proratedDiscount: { type: Number, default: 0, min: 0 },
    refundAmount: { type: Number, default: 0, min: 0 },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: '', trim: true },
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
      enum: [
        'Pending',
        'Confirmed',
        'Shipped',
        'Out for Delivery',
        'Delivered',
        'Cancelled',
        'Partially Cancelled',
        'PENDING',
        'CONFIRMED',
        'SHIPPED',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'CANCELLED',
        'PARTIALLY_CANCELLED'
      ],
      required: true
    },
    note: { type: String, default: '', trim: true },
    // Written by the admin and shown to the customer
    reason: { type: String, default: '', trim: true },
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
      regularSubtotal: { type: Number, default: 0, min: 0 },
      productSavings: { type: Number, default: 0, min: 0 },
      productDiscount: { type: Number, default: 0, min: 0 },
      subtotal: { type: Number, required: true, min: 0 },
      discount: { type: Number, default: 0, min: 0 },
      couponDiscount: { type: Number, default: 0, min: 0 },
      totalSaved: { type: Number, default: 0, min: 0 },
      couponCode: { type: String, default: '', trim: true, uppercase: true },
      shippingCharge: { type: Number, default: 0, min: 0 },
      handlingFee: { type: Number, default: 0, min: 0 },
      freeShippingThreshold: { type: Number, default: 1999, min: 0 },
      taxAmount: { type: Number, default: 0, min: 0 },
      payableAmount: { type: Number, required: true, min: 0 },
      storeCreditApplied: { type: Number, default: 0, min: 0 },
      remainingPayable: { type: Number, default: null, min: 0 },
      storeCreditReleased: { type: Number, default: 0, min: 0 },
      couponReleased: { type: Boolean, default: false }
    },
    paymentMethod: {
      type: String,
      enum: ['COD', 'RAZORPAY', 'WALLET'],
      required: true
    },
    paymentStatus: {
      type: String,
      enum: [
        'Pending',
        'Paid',
        'Failed',
        'Refund Initiated',
        'Partially Refunded',
        'Refunded',
        'PENDING',
        'PAID',
        'FAILED',
        'REFUND_INITIATED',
        'PARTIALLY_REFUNDED',
        'REFUNDED'
      ],
      default: 'Pending'
    },
    orderStatus: {
      type: String,
      enum: [
        'Pending',
        'Confirmed',
        'Shipped',
        'Out for Delivery',
        'Delivered',
        'Cancelled',
        'Partially Cancelled',
        'PENDING',
        'CONFIRMED',
        'SHIPPED',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'CANCELLED',
        'PARTIALLY_CANCELLED'
      ],
      default: 'Pending',
      index: true
    },
    refundedAmount: { type: Number, default: 0, min: 0 },
    deliveredAt: { type: Date, default: null },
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
      pickupStatus: {
        type: String,
        enum: ['NONE', 'PENDING_APPROVAL', 'SCHEDULED', 'PICKED_UP', 'REJECTED'],
        default: 'NONE'
      },
      expectedPickupDate: { type: Date, default: null },
      pickedUpAt: { type: Date, default: null },
      refundTransferred: { type: Boolean, default: false },
      refundTransferredAt: { type: Date, default: null },
      requestedAt: { type: Date, default: null },
      reviewedAt: { type: Date, default: null }
    },
    statusHistory: { type: [statusHistorySchema], default: [] }
  },
  { timestamps: true }
);

export default mongoose.model('Order', orderSchema);