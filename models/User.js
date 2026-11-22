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
    isBlocked: { type: Boolean, default: false }
  },
  { timestamps: true }
  
);

export default mongoose.model('User', userSchema);