import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema({
  clientName: { type: String, required: true, trim: true, maxlength: 100 },
  text: { type: String, required: true, trim: true, maxlength: 2000 },
  rating: { type: Number, min: 1, max: 5, default: 5 },
  avatarStyle: { type: String, enum: ['male', 'female', 'neutral'], default: 'neutral' },
  active: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0 },
}, { timestamps: true });

export default mongoose.models.Review || mongoose.model('Review', reviewSchema);
