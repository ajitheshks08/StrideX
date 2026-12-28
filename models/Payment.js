// models/Payment.js
import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    method: { type: String, enum: ['COD', 'RAZORPAY', 'WALLET'], required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['Created', 'Authorized', 'Paid', 'Failed', 'Refund Initiated', 'Refunded'],
      default: 'Created'
    },
    razorpayOrderId: { type: String, default: '', index: true },
    razorpayPaymentId: { type: String, default: '', index: true },
    razorpayRefundId: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    verifiedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.model('Payment', paymentSchema);