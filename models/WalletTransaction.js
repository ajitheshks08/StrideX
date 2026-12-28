import mongoose from 'mongoose';

const walletTransactionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['CREDIT', 'DEBIT'], required: true },
    amount: { type: Number, required: true, min: 0 },
    balanceAfter: { type: Number, required: true, min: 0 },
    source: {
      type: String,
      enum: ['ORDER_PAYMENT', 'ORDER_REFUND', 'RETURN_REFUND', 'REFERRAL_REWARD'],
      required: true
    },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    note: { type: String, default: '', trim: true }
  },
  { timestamps: true }
);

export default mongoose.model('WalletTransaction', walletTransactionSchema);
