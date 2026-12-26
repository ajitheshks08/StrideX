// models/User.js
import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    profileImage: { type: String, default: '/images/default-avatar.png' },
    googleId: { type: String, default: null },
    password: { type: String, required: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    isBlocked: { type: Boolean, default: false },
    storeCredit: { type: Number, default: 0, min: 0 },
    referralCode: { type: String, unique: true, sparse: true, uppercase: true, trim: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    referralRewardClaimed: { type: Boolean, default: false },
    referralCount: { type: Number, default: 0, min: 0 },
    referralRewardsEarned: { type: Number, default: 0, min: 0 }
  },
  { timestamps: true }
);

export default mongoose.model('User', userSchema);