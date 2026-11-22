import mongoose from 'mongoose';

const categorySchema = new mongoose.Schema(
  {
    department: {
      type: String,
      required: true,
      trim: true
    },
    category: {
      type: String,
      required: true,
      trim: true
    },
    subCategory: {
      type: String,
      required: true,
      trim: true
    },
    bannerImage: {
      type: String,
      default: '/images/default-category.png'
    },
    description: {
      type: String,
      trim: true,
      default: ''
    },
    isListed: {
      type: Boolean,
      default: true
    },
    isDeleted: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

export default mongoose.model('Category', categorySchema);