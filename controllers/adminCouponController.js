import mongoose from 'mongoose';
import Coupon from '../models/Coupon.js';

export const getAdminCoupons = async (req, res) => {
  try {
    const filterTab = ['all', 'active', 'scheduled', 'expired'].includes(req.query.filter)
      ? req.query.filter
      : 'all';
    const search = String(req.query.search || '').trim().toUpperCase();
    const now = new Date();

    const query = {};
    if (search) {
      query.code = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const allCoupons = await Coupon.find(query).sort({ createdAt: -1 }).lean();

    const counts = {
      all: allCoupons.length,
      active: 0,
      scheduled: 0,
      expired: 0
    };

    const enriched = allCoupons.map((c) => {
      const starts = c.startsAt ? new Date(c.startsAt) : null;
      const ends = c.expiresAt ? new Date(c.expiresAt) : null;
      const limitReached = c.totalUsageLimit != null && Number(c.usedCount || 0) >= Number(c.totalUsageLimit);

      let status = 'Active';
      if (!c.isActive || (ends && ends < now) || limitReached) {
        status = 'Expired';
        counts.expired += 1;
      } else if (starts && starts > now) {
        status = 'Scheduled';
        counts.scheduled += 1;
      } else {
        counts.active += 1;
      }

      return { ...c, computedStatus: status };
    });

    const coupons =
      filterTab === 'all'
        ? enriched
        : enriched.filter((c) => c.computedStatus.toLowerCase() === filterTab);

    return res.render('admin/couponsList', {
      coupons,
      counts,
      filterTab,
      search,
      adminEmail: req.session.adminEmail || 'admin@stridex.com',
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (err) {
    console.error('Admin Get Coupons Error:', err);
    return res.redirect('/admin/dashboard');
  }
};

export const getNewAdminCoupon = (req, res) => {
  return res.render('admin/couponForm', {
    coupon: null,
    adminEmail: req.session.adminEmail || 'admin@stridex.com',
    error: res.locals.errorMessage
  });
};

export const createAdminCoupon = async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const discountType = req.body.discountType === 'FLAT' ? 'FLAT' : 'PERCENT';
    const discountValue = Number(req.body.discountValue || 0);
    const minOrderAmount = Math.max(0, Number(req.body.minOrderAmount || 0));
    // Max discount only makes sense for percentage coupons
    const maxDiscountAmount =
      discountType === 'PERCENT' &&
      req.body.maxDiscountAmount !== '' && req.body.maxDiscountAmount != null
        ? Math.max(0, Number(req.body.maxDiscountAmount))
        : null;
    const totalUsageLimit =
      req.body.totalUsageLimit !== '' && req.body.totalUsageLimit != null
        ? Math.max(1, Number(req.body.totalUsageLimit))
        : null;
    const usageLimitPerUser = Math.max(1, Number(req.body.usageLimitPerUser || 1));
    const startsAt = req.body.startsAt ? new Date(req.body.startsAt) : null;
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;

    if (!code || discountValue <= 0) {
      req.session.errorMessage = 'Enter a valid coupon code and discount value.';
      return res.redirect('/admin/coupons/new');
    }

    if (discountType === 'PERCENT' && discountValue > 100) {
      req.session.errorMessage = 'Percentage discount cannot be more than 100%.';
      return res.redirect('/admin/coupons/new');
    }

    await Coupon.create({
      code,
      title: String(req.body.title || code).trim(),
      description: String(req.body.description || '').trim(),
      discountType,
      discountValue,
      minOrderAmount,
      maxDiscountAmount,
      startsAt,
      expiresAt,
      totalUsageLimit,
      usageLimitPerUser,
      isActive: true
    });

    req.session.successMessage = `Coupon ${code} published.`;
    return res.redirect('/admin/coupons');
  } catch (err) {
    req.session.errorMessage =
      err?.code === 11000 ? 'Coupon code already exists.' : 'Failed to create coupon.';
    return res.redirect('/admin/coupons/new');
  }
};

export const toggleAdminCoupon = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.redirect('/admin/coupons');
  const coupon = await Coupon.findById(req.params.id);
  if (coupon) {
    coupon.isActive = !coupon.isActive;
    await coupon.save();
    req.session.successMessage = `Coupon ${coupon.code} ${coupon.isActive ? 'activated' : 'disabled'}.`;
  }
  return res.redirect('/admin/coupons');
};

export const deleteAdminCoupon = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.redirect('/admin/coupons');
  await Coupon.findByIdAndDelete(req.params.id);
  req.session.successMessage = 'Coupon deleted.';
  return res.redirect('/admin/coupons');
};