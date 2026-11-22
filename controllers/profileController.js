import fs from 'fs';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Address from '../models/Address.js';
import sendEmail from '../utils/mailer.js';
import {
  isValidName,
  isValidEmail,
  isValidPhone,
  isStrongPassword,
  isValidOtp,
  isValidPincode
} from '../utils/validator.js';

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

const removeUploadedFile = (file) => {
  if (file?.path) {
    fs.unlink(file.path, () => {});
  }
};

// View Profile Page (Details + Image + All Addresses)
export const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/login');

    const addresses = await Address.find({ userId: user._id }).sort({ isDefault: -1, createdAt: -1 });
    const oldAddressInput = req.session.oldAddressInput || null;
    delete req.session.oldAddressInput;

    res.render('user/profile', {
      user,
      addresses,
      oldInput: oldAddressInput,
      message: res.locals.successMessage,
      error: res.locals.errorMessage
    });
  } catch (error) {
    console.error('Get Profile Error:', error);
    res.redirect('/');
  }
};

// Render Edit Profile Page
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

// Handle Edit Profile Submission (Name, Phone, Image + OTP if Email Changed)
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
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: 'Enter a valid name (2–50 letters only).',
        message: null
      });
    }

    if (!isValidEmail(email)) {
      removeUploadedFile(req.file);
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: 'Please enter a valid email address.',
        message: null
      });
    }

    if (phone && phone.trim() !== '' && !isValidPhone(phone)) {
      removeUploadedFile(req.file);
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: req.body,
        error: 'Please enter a valid 10-digit mobile number.',
        message: null
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (normalizedEmail !== user.email) {
      const emailExists = await User.findOne({ email: normalizedEmail });
      if (emailExists) {
        removeUploadedFile(req.file);
        return res.status(400).render('user/editProfile', {
          user,
          oldInput: req.body,
          error: 'That email is already used by another account.',
          message: null
        });
      }
    }

    // Update name, phone, and profile image (if a new file was uploaded)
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
        otpExpiry: Date.now() + 60 * 1000
      };

      await sendEmail(
        normalizedEmail,
        'StrideX - Verify Your New Email',
        `<p>Your OTP to confirm your new StrideX email is: <strong>${otp}</strong></p>
         <p>Expires in 60 seconds.</p>`
      );

      return res.redirect('/profile/verify-email');
    }

    req.session.successMessage = 'Profile updated successfully!';
    res.redirect('/profile');
  } catch (error) {
    removeUploadedFile(req.file);
    console.error('Edit Profile Error:', error);
    req.session.errorMessage = 'Failed to update profile.';
    res.redirect('/profile');
  }
};

// Render Email Change OTP Verification Page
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

// Verify Email Change OTP & Update Email in DB
export const postVerifyEmailChange = async (req, res) => {
  try {
    const otp = req.body.otp?.trim();
    const emailChange = req.session.emailChange;

    if (!emailChange) return res.redirect('/profile');

    if (Date.now() > emailChange.otpExpiry) {
      return res.status(400).render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds: 0,
        error: 'OTP expired. Please edit your profile again to request a new code.'
      });
    }

    if (!isValidOtp(otp) || otp !== emailChange.otp) {
      const remainingSeconds = Math.max(0, Math.floor((emailChange.otpExpiry - Date.now()) / 1000));
      return res.status(400).render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds,
        error: 'Invalid 6-digit OTP. Please try again.'
      });
    }

    await User.findByIdAndUpdate(req.session.user.id, { email: emailChange.newEmail });
    req.session.user.email = emailChange.newEmail;
    req.session.emailChange = null;

    req.session.successMessage = 'Email updated and verified!';
    res.redirect('/profile');
  } catch (error) {
    console.error('Verify Email Change Error:', error);
    req.session.errorMessage = 'Email verification failed.';
    res.redirect('/profile');
  }
};

// Change Password (Inside Edit Profile)
export const postChangePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/login');

    if (!user.password) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'Google-linked accounts do not have a local password to change.',
        message: null
      });
    }

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'All password fields are required.',
        message: null
      });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'Current password is incorrect.',
        message: null
      });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'New password must be at least 8 characters with uppercase, lowercase, number, and special character.',
        message: null
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'New passwords do not match.',
        message: null
      });
    }

    if (currentPassword === newPassword) {
      return res.status(400).render('user/editProfile', {
        user,
        oldInput: null,
        error: 'New password must be different from your current password.',
        message: null
      });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    req.session.successMessage = 'Password changed successfully!';
    res.redirect('/profile/edit');
  } catch (error) {
    console.error('Change Password Error:', error);
    req.session.errorMessage = 'Failed to change password.';
    res.redirect('/profile/edit');
  }
};

// Add New Address
export const postAddAddress = async (req, res) => {
  try {
    const { fullName, phone, street, city, state, pincode, isDefault } = req.body;
    const userId = req.session.user.id;

    const failValidation = (msg) => {
      req.session.errorMessage = msg;
      req.session.oldAddressInput = req.body;
      return res.redirect('/profile');
    };

    if (!isValidName(fullName)) return failValidation('Enter a valid recipient name (2–50 letters).');
    if (!isValidPhone(phone)) return failValidation('Enter a valid 10-digit phone number.');
    if (!street?.trim() || !city?.trim() || !state?.trim()) {
      return failValidation('Street, city, and state are required.');
    }
    if (!isValidPincode(pincode)) return failValidation('Enter a valid 6-digit PIN code.');

    const existingCount = await Address.countDocuments({ userId });
    const makeDefault = isDefault === 'on' || existingCount === 0;

    if (makeDefault) {
      await Address.updateMany({ userId }, { $set: { isDefault: false } });
    }

    await Address.create({
      userId,
      fullName: fullName.trim(),
      phone: phone.trim(),
      street: street.trim(),
      city: city.trim(),
      state: state.trim(),
      pincode: pincode.trim(),
      isDefault: makeDefault
    });

    req.session.successMessage = 'Address added!';
    res.redirect('/profile');
  } catch (error) {
    console.error('Add Address Error:', error);
    req.session.errorMessage = 'Failed to add address.';
    res.redirect('/profile');
  }
};

// Edit Existing Address
export const postEditAddress = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      req.session.errorMessage = 'Invalid address ID.';
      return res.redirect('/profile');
    }

    const { fullName, phone, street, city, state, pincode } = req.body;

    if (!isValidName(fullName)) {
      req.session.errorMessage = 'Enter a valid recipient name (2–50 letters).';
      return res.redirect('/profile');
    }
    if (!isValidPhone(phone)) {
      req.session.errorMessage = 'Enter a valid 10-digit phone number.';
      return res.redirect('/profile');
    }
    if (!street?.trim() || !city?.trim() || !state?.trim()) {
      req.session.errorMessage = 'Street, city, and state are required.';
      return res.redirect('/profile');
    }
    if (!isValidPincode(pincode)) {
      req.session.errorMessage = 'Enter a valid 6-digit PIN code.';
      return res.redirect('/profile');
    }

    await Address.findOneAndUpdate(
      { _id: id, userId: req.session.user.id },
      {
        fullName: fullName.trim(),
        phone: phone.trim(),
        street: street.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim()
      }
    );

    req.session.successMessage = 'Address updated!';
    res.redirect('/profile');
  } catch (error) {
    console.error('Edit Address Error:', error);
    req.session.errorMessage = 'Failed to update address.';
    res.redirect('/profile');
  }
};

// Delete Address (DELETE /addresses/:id)
export const deleteAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid address ID.' });
    }

    await Address.findOneAndDelete({ _id: req.params.id, userId: req.session.user.id });
    res.status(200).json({ success: true, message: 'Address deleted.' });
  } catch (error) {
    console.error('Delete Address Error:', error);
    res.status(500).json({ success: false, message: 'Failed to delete address.' });
  }
};

// Set Default Address (PATCH /addresses/:id/default)
export const setDefaultAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid address ID.' });
    }

    const userId = req.session.user.id;
    await Address.updateMany({ userId }, { $set: { isDefault: false } });
    await Address.findOneAndUpdate({ _id: req.params.id, userId }, { $set: { isDefault: true } });

    res.status(200).json({ success: true, message: 'Default address updated!' });
  } catch (error) {
    console.error('Default Address Error:', error);
    res.status(500).json({ success: false, message: 'Failed to set default address.' });
  }
};