import crypto from 'crypto';
import Coupon from '../models/Coupon.js';
import User from '../models/User.js';

export const ensureReferralCode = async (userId) => {
  const user = await User.findById(userId).select('referralCode name');
  if (!user) return null;
  if (user.referralCode) return user.referralCode;

  for (let i = 0; i < 5; i += 1) {
    const prefix = (user.name || 'STX').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `${prefix}${suffix}`;
    try {
      const updated = await User.findOneAndUpdate(
        { _id: userId, referralCode: { $in: [null, ''] } },
        { $set: { referralCode: candidate } },
        { new: true }
      );
      if (updated?.referralCode) return updated.referralCode;
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  return null;
};

export const getAvailableCouponsForUser = async (userId) => {
  const now = new Date();
  return Coupon.find({
    isActive: true,
    $and: [
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $or: [{ isPersonal: false, assignedTo: null }, { assignedTo: userId }] }
    ]
  })
    .sort({ isPersonal: -1, createdAt: -1 })
    .lean();
};

export const applyReferralCode = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const code = String(req.body.referralCode || '').trim().toUpperCase();

    if (!code) {
      req.session.errorMessage = 'Please enter a referral code.';
      return res.redirect('/profile?tab=referral');
    }

    const currentUser = await User.findById(userId);
    if (!currentUser) return res.redirect('/login');

    if (currentUser.referredBy) {
      req.session.errorMessage = 'A referral code has already been applied to your account.';
      return res.redirect('/profile?tab=referral');
    }

    const referrer = await User.findOne({ referralCode: code });
    if (!referrer || String(referrer._id) === String(currentUser._id)) {
      req.session.errorMessage = 'Invalid or self-referral code.';
      return res.redirect('/profile?tab=referral');
    }

    currentUser.referredBy = referrer._id;
    await currentUser.save();

    // Issue a personal ₹300 welcome coupon to the referred user
    const welcomeCode = `WELCOME-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    await Coupon.create({
      code: welcomeCode,
      title: 'Referral Welcome Offer',
      description: `₹300 off on orders above ₹1,499 (invited by ${referrer.name || 'a friend'})`,
      discountType: 'FLAT',
      discountValue: 300,
      minOrderAmount: 1499,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      isPersonal: true,
      assignedTo: currentUser._id,
      usageLimitPerUser: 1
    });

    req.session.successMessage = `Referral applied! Coupon ${welcomeCode} (₹300 off) was added to Coupons & Offers.`;
    return res.redirect('/profile?tab=coupons');
  } catch (error) {
    console.error('Apply Referral Error:', error);
    req.session.errorMessage = 'Could not apply referral code right now.';
    return res.redirect('/profile?tab=referral');
  }
};

export const awardReferrerCreditOnFirstOrder = async (userId, session = null) => {
  const sessionOpt = session ? { session } : {};
  const referee = await User.findById(userId).select('referredBy referralRewardClaimed').session(session || null);
  if (!referee?.referredBy || referee.referralRewardClaimed) return 0;

  const rewardAmount = 300;
  const claimed = await User.findOneAndUpdate(
    { _id: userId, referralRewardClaimed: false },
    { $set: { referralRewardClaimed: true } },
    { new: true, ...sessionOpt }
  );
  if (!claimed) return 0;

  await User.findByIdAndUpdate(
    referee.referredBy,
    {
      $inc: {
        storeCredit: rewardAmount,
        referralCount: 1,
        referralRewardsEarned: rewardAmount
      }
    },
    sessionOpt
  );

  return rewardAmount;
};