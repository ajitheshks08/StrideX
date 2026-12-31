import crypto from 'crypto';
import mongoose from 'mongoose';
import Coupon from '../models/Coupon.js';
import User from '../models/User.js';
import { creditWallet } from '../utils/wallet.js';

const REFERRAL_FRIEND_DISCOUNT = 200;
const REFERRAL_FRIEND_MIN_ORDER = 999;
const REFERRAL_CREDIT_AMOUNT = 300;

export const ensureUserReferralCode = async (user) => {
  if (!user) return '';
  if (user.referralCode) return user.referralCode;

  const base = (user.name || 'STRIDE')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 5)
    .toUpperCase()
    .padEnd(5, 'X');

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `STRIDE-${base}${suffix}`;
    try {
      const updated = await User.findOneAndUpdate(
        {
          _id: user._id,
          $or: [
            { referralCode: null },
            { referralCode: '' },
            { referralCode: { $exists: false } }
          ]
        },
        { $set: { referralCode: candidate } },
        { returnDocument: 'after' }
      );
      if (updated?.referralCode) {
        user.referralCode = updated.referralCode;
        return updated.referralCode;
      }
      const existing = await User.findById(user._id).select('referralCode').lean();
      if (existing?.referralCode) {
        user.referralCode = existing.referralCode;
        return existing.referralCode;
      }
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  return '';
};

export const issueFriendWelcomeCoupon = async ({ refereeId, referrerName, session = null }) => {
  const existing = await Coupon.findOne({
    assignedTo: refereeId,
    title: 'Referral Welcome Offer'
  })
    .session(session || null)
    .lean();
  if (existing) return existing;

  const code = `REF${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const payload = {
    code,
    title: 'Referral Welcome Offer',
    description: `Flat ₹${REFERRAL_FRIEND_DISCOUNT} off on orders above ₹${REFERRAL_FRIEND_MIN_ORDER}${referrerName ? ` (invited by ${referrerName})` : ''}`,
    discountType: 'FLAT',
    discountValue: REFERRAL_FRIEND_DISCOUNT,
    minOrderAmount: REFERRAL_FRIEND_MIN_ORDER,
    startsAt: new Date(),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    totalUsageLimit: 1,
    usedCount: 0,
    usageLimitPerUser: 1,
    isActive: true,
    isPersonal: true,
    assignedTo: refereeId
  };

  if (session) {
    const [doc] = await Coupon.create([payload], { session });
    return doc;
  }
  return Coupon.create(payload);
};

export const attachReferralOnSignup = async ({ refereeId, referralCode, session = null }) => {
  const cleanCode = String(referralCode || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const referrer = await User.findOne({ referralCode: cleanCode })
    .select('_id name')
    .session(session || null);
  if (!referrer || String(referrer._id) === String(refereeId)) {
    return null;
  }

  const updatedReferee = await User.findOneAndUpdate(
    { _id: refereeId, referredBy: null },
    { $set: { referredBy: referrer._id } },
    { returnDocument: 'after', ...(session ? { session } : {}) }
  );
  if (!updatedReferee) return null;

  const coupon = await issueFriendWelcomeCoupon({
    refereeId,
    referrerName: referrer.name,
    session
  });

  return { referrer, coupon };
};

export const postApplyReferralCode = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const code = String(req.body.referralCode || '').trim().toUpperCase();

    if (!code) {
      req.session.errorMessage = 'Please enter a referral code.';
      return res.redirect('/profile?tab=referral');
    }

    const referee = await User.findById(userId);
    if (!referee) return res.redirect('/login');

    if (referee.referredBy) {
      req.session.errorMessage = 'A referral code is already linked to your account.';
      return res.redirect('/profile?tab=referral');
    }

    const referrer = await User.findOne({ referralCode: code }).select('_id name');
    if (!referrer || String(referrer._id) === String(referee._id)) {
      req.session.errorMessage = 'Invalid or self-referral code.';
      return res.redirect('/profile?tab=referral');
    }

    referee.referredBy = referrer._id;
    await referee.save();

    const coupon = await issueFriendWelcomeCoupon({
      refereeId: referee._id,
      referrerName: referrer.name
    });

    req.session.successMessage = `Referral linked! Coupon ${coupon.code} (₹${REFERRAL_FRIEND_DISCOUNT} off) is ready in Coupons & Offers.`;
    return res.redirect('/profile?tab=coupons');
  } catch (err) {
    console.error('Apply Referral Error:', err);
    req.session.errorMessage = 'Could not apply referral code.';
    return res.redirect('/profile?tab=referral');
  }
};

export const awardReferrerCreditOnDelivery = async ({ refereeId, session = null }) => {
  if (!refereeId || !mongoose.Types.ObjectId.isValid(String(refereeId))) {
    return 0;
  }

  const sessionOpt = session ? { session } : {};
  const claimedReferee = await User.findOneAndUpdate(
    {
      _id: refereeId,
      referredBy: { $ne: null },
      referralRewardClaimed: false
    },
    { $set: { referralRewardClaimed: true } },
    { returnDocument: 'after', ...sessionOpt }
  );

  if (!claimedReferee?.referredBy) return 0;

  await creditWallet({
    userId: claimedReferee.referredBy,
    amount: REFERRAL_CREDIT_AMOUNT,
    source: 'REFERRAL_REWARD',
    note: 'Referral reward',
    session
  });
  await User.findByIdAndUpdate(
    claimedReferee.referredBy,
    {
      $inc: {
        referralCount: 1,
        referralRewardsEarned: REFERRAL_CREDIT_AMOUNT
      }
    },
    sessionOpt
  );

  return REFERRAL_CREDIT_AMOUNT;
};