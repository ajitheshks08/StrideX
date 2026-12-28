import fs from 'fs';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Address from '../models/Address.js';
import Order from '../models/Order.js';
import Coupon from '../models/Coupon.js';
import WalletTransaction from '../models/WalletTransaction.js';
import { hydrateOrdersWithProducts } from './orderController.js';
import { ensureUserReferralCode } from './referralController.js';
import sendEmail from '../utils/mailer.js';
import {
  AUTH_ERRORS,
  EMAIL_TEMPLATES,
  HTTP_STATUS,
  PROFILE_ERRORS,
  PROFILE_MESSAGES
} from '../utils/errorConstants.js';
import {
  isValidName,
  isValidEmail,
  isStrongPassword,
  isValidOtp,
  validateAddress
} from '../utils/validator.js';

const OTP_TTL_MS = 60 * 1000;
const BCRYPT_SALT_ROUNDS = 10;

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

const wantsJson = (req) => Boolean(req.headers.accept?.includes('application/json'));

// Address actions are used by page forms (redirect) and by fetch (JSON)
const sendAddressResult = (req, res, { success, message, status, address }) => {
  if (wantsJson(req)) {
    return res.status(status).json({ success, message, ...(address ? { address } : {}) });
  }
  req.session[success ? 'successMessage' : 'errorMessage'] = message;
  return res.redirect('/profile?tab=addresses');
};

const removeUploadedFile = (file) => {
  if (file?.path) {
    fs.unlink(file.path, () => {});
  }
};

export const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/login');

    await ensureUserReferralCode(user);

    if (req.session.user) {
      req.session.user.storeCredit = Number(user.storeCredit || 0);
    }

    const now = new Date();
    const [addresses, rawOrders, rawCoupons, walletTransactions] = await Promise.all([
      Address.find({ userId: user._id }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      Order.find({ userId: user._id }).sort({ createdAt: -1 }).lean(),
      Coupon.find({
        isActive: true,
        $and: [
          { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
          { $or: [{ isPersonal: false, assignedTo: null }, { assignedTo: user._id }] }
        ]
      })
        .sort({ isPersonal: -1, createdAt: -1 })
        .lean(),
      WalletTransaction.find({ userId: user._id }).sort({ createdAt: -1, _id: -1 }).lean()
    ]);

    const availableCoupons = rawCoupons.map((c) => {
      const perUserLimit = Math.max(1, Number(c.usageLimitPerUser || 1));
      const userEntry = (c.usedBy || []).find(
        (u) => String(u.userId) === String(user._id)
      );
      const userUsedCount = Number(userEntry?.usedCount || 0);
      const totalLimitReached =
        c.totalUsageLimit != null &&
        Number(c.usedCount || 0) >= Number(c.totalUsageLimit);

      return {
        ...c,
        userUsedCount,
        isUsed: userUsedCount >= perUserLimit,
        isLimitReached: totalLimitReached
      };
    });

    const orders = await hydrateOrdersWithProducts(rawOrders);

    const oldAddressInput = req.session.oldAddressInput || null;
    delete req.session.oldAddressInput;

    res.render('user/profile', {
      user,
      addresses,
      orders,
      availableCoupons,
      walletTransactions,
      oldInput: oldAddressInput,
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Profile Error:', error);
    res.redirect('/');
  }
};

export const getEditProfile = async (req, res) => {
  try {
    const id = req.session.user?.id || req.session.user?._id || req.session.userId;
    if (!id) return res.redirect('/login');

    const user = await User.findById(id);
    if (!user) return res.redirect('/login');

    res.render('user/editProfile', {
      user,
      oldInput: null,
      error: res.locals.errorMessage,
      message: res.locals.successMessage
    });
  } catch (error) {
    console.error('Get Edit Profile Error:', error);
    res.redirect('/profile');
  }
};

export const postEditProfile = async (req, res) => {
  try {
    const { name, phone, email } = req.body;
    const user = await User.findById(req.session.user.id);
    if (!user) {
      removeUploadedFile(req.file);
      return res.redirect('/login');
    }

    if (!isValidName(name)) {
      removeUploadedFile(req.file);
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: AUTH_ERRORS.INVALID_NAME,
        message: null
      });
    }

    if (!isValidEmail(email)) {
      removeUploadedFile(req.file);
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: AUTH_ERRORS.INVALID_EMAIL,
        message: null
      });
    }

    if (phone && phone.trim() !== '' && !isValidPhone(phone)) {
      removeUploadedFile(req.file);
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: AUTH_ERRORS.INVALID_PHONE,
        message: null
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (normalizedEmail !== user.email) {
      const emailExists = await User.findOne({ email: normalizedEmail });
      if (emailExists) {
        removeUploadedFile(req.file);
        return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
          user,
          oldInput: req.body,
          error: AUTH_ERRORS.EMAIL_USED_BY_OTHER,
          message: null
        });
      }
    }

    user.name = name.trim();
    user.phone = phone ? phone.trim() : '';
    if (req.file) {
      user.profileImage = '/images/' + req.file.filename;
    }
    await user.save();

    req.session.user.name = user.name;

    if (normalizedEmail !== user.email) {
      const otp = generateOTP();
      req.session.emailChange = {
        newEmail: normalizedEmail,
        otp,
        otpExpiry: Date.now() + OTP_TTL_MS
      };

      await sendEmail(
        normalizedEmail,
        EMAIL_TEMPLATES.EMAIL_CHANGE_OTP_SUBJECT,
        `<p>Your OTP to confirm your new StrideX email is: <strong>${otp}</strong></p>
         <p>Expires in 60 seconds.</p>`
      );

      return res.redirect('/profile/verify-email');
    }

    req.session.successMessage = PROFILE_MESSAGES.PROFILE_UPDATED;
    res.redirect('/profile');
  } catch (error) {
    removeUploadedFile(req.file);
    console.error('Edit Profile Error:', error);
    req.session.errorMessage = PROFILE_ERRORS.UPDATE_FAILED;
    res.redirect('/profile');
  }
};

export const getVerifyEmailChange = (req, res) => {
  if (!req.session.emailChange) {
    return res.redirect('/profile');
  }
  const remainingSeconds = Math.max(
    0,
    Math.floor((req.session.emailChange.otpExpiry - Date.now()) / 1000)
  );
  res.render('user/verifyEmailChange', {
    newEmail: req.session.emailChange.newEmail,
    remainingSeconds,
    error: null
  });
};

export const postVerifyEmailChange = async (req, res) => {
  try {
    const otp = req.body.otp?.trim();
    const emailChange = req.session.emailChange;

    if (!emailChange) return res.redirect('/profile');

    if (Date.now() > emailChange.otpExpiry) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds: 0,
        error: AUTH_ERRORS.EMAIL_CHANGE_OTP_EXPIRED
      });
    }

    if (!isValidOtp(otp) || otp !== emailChange.otp) {
      const remainingSeconds = Math.max(0, Math.floor((emailChange.otpExpiry - Date.now()) / 1000));
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds,
        error: AUTH_ERRORS.INVALID_OTP
      });
    }

    await User.findByIdAndUpdate(req.session.user.id, { email: emailChange.newEmail });
    req.session.user.email = emailChange.newEmail;
    req.session.emailChange = null;

    req.session.successMessage = PROFILE_MESSAGES.EMAIL_VERIFIED_UPDATED;
    res.redirect('/profile');
  } catch (error) {
    console.error('Verify Email Change Error:', error);
    req.session.errorMessage = PROFILE_ERRORS.EMAIL_VERIFY_FAILED;
    res.redirect('/profile');
  }
};

export const postChangePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/login');

    if (!user.password) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.GOOGLE_NO_LOCAL_PASSWORD,
        message: null
      });
    }

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.PASSWORD_FIELDS_REQUIRED,
        message: null
      });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.CURRENT_PASSWORD_INCORRECT,
        message: null
      });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.WEAK_NEW_PASSWORD,
        message: null
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.NEW_PASSWORD_MISMATCH,
        message: null
      });
    }

    if (currentPassword === newPassword) {
      return res.status(HTTP_STATUS.BAD_REQUEST).render('user/editProfile', {
        user,
        oldInput: null,
        error: AUTH_ERRORS.SAME_AS_CURRENT_PASSWORD,
        message: null
      });
    }

    user.password = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
    await user.save();

    req.session.successMessage = PROFILE_MESSAGES.PASSWORD_CHANGED;
    res.redirect('/profile/edit');
  } catch (error) {
    console.error('Change Password Error:', error);
    req.session.errorMessage = PROFILE_ERRORS.PASSWORD_CHANGE_FAILED;
    res.redirect('/profile/edit');
  }
};

export const postAddAddress = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { error, address } = validateAddress(req.body);
    if (error) {
      if (!wantsJson(req)) req.session.oldAddressInput = req.body;
      return sendAddressResult(req, res, {
        success: false,
        message: error,
        status: HTTP_STATUS.BAD_REQUEST
      });
    }

    const existingCount = await Address.countDocuments({ userId });
    const makeDefault = req.body.isDefault === 'on' || existingCount === 0;

    if (makeDefault) {
      await Address.updateMany({ userId }, { $set: { isDefault: false } });
    }

    const savedAddress = await Address.create({ ...address, userId, isDefault: makeDefault });

    return sendAddressResult(req, res, {
      success: true,
      message: PROFILE_MESSAGES.ADDRESS_ADDED,
      status: HTTP_STATUS.CREATED,
      address: savedAddress
    });
  } catch (error) {
    console.error('Add Address Error:', error);
    return sendAddressResult(req, res, {
      success: false,
      message: PROFILE_ERRORS.ADD_ADDRESS_FAILED,
      status: HTTP_STATUS.SERVER_ERROR
    });
  }
};

export const postEditAddress = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendAddressResult(req, res, {
        success: false,
        message: PROFILE_ERRORS.INVALID_ADDRESS_ID,
        status: HTTP_STATUS.BAD_REQUEST
      });
    }

    const { error, address } = validateAddress(req.body);
    if (error) {
      return sendAddressResult(req, res, {
        success: false,
        message: error,
        status: HTTP_STATUS.BAD_REQUEST
      });
    }

    const updatedAddress = await Address.findOneAndUpdate(
      { _id: id, userId: req.session.user.id },
      address,
      { returnDocument: 'after' }
    );
    if (!updatedAddress) {
      return sendAddressResult(req, res, {
        success: false,
        message: PROFILE_ERRORS.ADDRESS_NOT_FOUND,
        status: HTTP_STATUS.NOT_FOUND
      });
    }

    return sendAddressResult(req, res, {
      success: true,
      message: PROFILE_MESSAGES.ADDRESS_UPDATED,
      status: HTTP_STATUS.OK,
      address: updatedAddress
    });
  } catch (error) {
    console.error('Edit Address Error:', error);
    return sendAddressResult(req, res, {
      success: false,
      message: PROFILE_ERRORS.EDIT_ADDRESS_FAILED,
      status: HTTP_STATUS.SERVER_ERROR
    });
  }
};

export const deleteAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return sendAddressResult(req, res, {
        success: false,
        message: PROFILE_ERRORS.INVALID_ADDRESS_ID,
        status: HTTP_STATUS.BAD_REQUEST
      });
    }

    await Address.findOneAndDelete({ _id: req.params.id, userId: req.session.user.id });
    return sendAddressResult(req, res, {
      success: true,
      message: PROFILE_MESSAGES.ADDRESS_DELETED,
      status: HTTP_STATUS.OK
    });
  } catch (error) {
    console.error('Delete Address Error:', error);
    return sendAddressResult(req, res, {
      success: false,
      message: PROFILE_ERRORS.DELETE_ADDRESS_FAILED,
      status: HTTP_STATUS.SERVER_ERROR
    });
  }
};

export const setDefaultAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return sendAddressResult(req, res, {
        success: false,
        message: PROFILE_ERRORS.INVALID_ADDRESS_ID,
        status: HTTP_STATUS.BAD_REQUEST
      });
    }

    const userId = req.session.user.id;
    const defaultAddress = await Address.findOneAndUpdate(
      { _id: req.params.id, userId },
      { $set: { isDefault: true } }
    );
    if (!defaultAddress) {
      return sendAddressResult(req, res, {
        success: false,
        message: PROFILE_ERRORS.ADDRESS_NOT_FOUND,
        status: HTTP_STATUS.NOT_FOUND
      });
    }
    await Address.updateMany(
      { userId, _id: { $ne: defaultAddress._id } },
      { $set: { isDefault: false } }
    );

    return sendAddressResult(req, res, {
      success: true,
      message: PROFILE_MESSAGES.DEFAULT_ADDRESS_UPDATED,
      status: HTTP_STATUS.OK
    });
  } catch (error) {
    console.error('Default Address Error:', error);
    return sendAddressResult(req, res, {
      success: false,
      message: PROFILE_ERRORS.DEFAULT_ADDRESS_FAILED,
      status: HTTP_STATUS.SERVER_ERROR
    });
  }
};

