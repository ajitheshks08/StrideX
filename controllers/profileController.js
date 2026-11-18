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

    res.render('user/profile', {
      user,
      addresses,
      message: req.query.message || null,
      error: req.query.error || null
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
      error: null,
      message: req.query.msg || null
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
      return res.render('user/editProfile', {
        user,
        error: 'Enter a valid name (2–50 letters only).',
        message: null
      });
    }

    if (!isValidEmail(email)) {
      removeUploadedFile(req.file);
      return res.render('user/editProfile', {
        user,
        error: 'Please enter a valid email address.',
        message: null
      });
    }

    if (phone && phone.trim() !== '' && !isValidPhone(phone)) {
      removeUploadedFile(req.file);
      return res.render('user/editProfile', {
        user,
        error: 'Please enter a valid 10-digit mobile number.',
        message: null
      });
    }

    // Update name, phone, and profile image (if a new file was uploaded)
    user.name = name.trim();
    user.phone = phone ? phone.trim() : '';
    if (req.file) {
      user.profileImage = '/images/' + req.file.filename;
    }
    await user.save();

    // Update session display name
    req.session.user.name = user.name;

    // Check if user typed a NEW email address
    const normalizedEmail = email.toLowerCase().trim();
    if (normalizedEmail !== user.email) {
      const emailExists = await User.findOne({ email: normalizedEmail });
      if (emailExists) {
        return res.render('user/editProfile', {
          user,
          error: 'That email is already used by another account.',
          message: null
        });
      }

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

    res.redirect('/profile?message=Profile updated successfully!');
  } catch (error) {
    removeUploadedFile(req.file);
    console.error('Edit Profile Error:', error);
    res.redirect('/profile?error=Failed to update profile.');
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
      return res.render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds: 0,
        error: 'OTP expired. Please edit your profile again to request a new code.'
      });
    }

    if (!isValidOtp(otp) || otp !== emailChange.otp) {
      const remainingSeconds = Math.max(0, Math.floor((emailChange.otpExpiry - Date.now()) / 1000));
      return res.render('user/verifyEmailChange', {
        newEmail: emailChange.newEmail,
        remainingSeconds,
        error: 'Invalid 6-digit OTP. Please try again.'
      });
    }

    await User.findByIdAndUpdate(req.session.user.id, { email: emailChange.newEmail });
    req.session.user.email = emailChange.newEmail;
    req.session.emailChange = null;

    res.redirect('/profile?message=Email updated and verified!');
  } catch (error) {
    console.error('Verify Email Change Error:', error);
    res.redirect('/profile?error=Email verification failed.');
  }
};

// Change Password (Inside Edit Profile)
export const postChangePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/login');

    if (!user.password) {
      return res.render('user/editProfile', {
        user,
        error: 'Google-linked accounts do not have a local password to change.',
        message: null
      });
    }

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.render('user/editProfile', {
        user,
        error: 'All password fields are required.',
        message: null
      });
    }

    // 1. Check current password
    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.render('user/editProfile', {
        user,
        error: 'Current password is incorrect.',
        message: null
      });
    }

    // 2. Validate new password strength & confirmation
    if (!isStrongPassword(newPassword)) {
      return res.render('user/editProfile', {
        user,
        error: 'New password must be at least 8 characters with uppercase, lowercase, number, and special character.',
        message: null
      });
    }

    if (newPassword !== confirmPassword) {
      return res.render('user/editProfile', {
        user,
        error: 'New passwords do not match.',
        message: null
      });
    }

    if (currentPassword === newPassword) {
      return res.render('user/editProfile', {
        user,
        error: 'New password must be different from your current password.',
        message: null
      });
    }

    // 3. Hash and save
    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    res.render('user/editProfile', {
      user,
      error: null,
      message: 'Password changed successfully!'
    });
  } catch (error) {
    console.error('Change Password Error:', error);
    res.redirect('/profile/edit?error=Failed to change password.');
  }
};

// Add New Address
export const postAddAddress = async (req, res) => {
  try {
    const { fullName, phone, street, city, state, pincode, isDefault } = req.body;
    const userId = req.session.user.id;

    if (!isValidName(fullName)) {
      return res.redirect('/profile?error=Enter a valid recipient name (2–50 letters).');
    }
    if (!isValidPhone(phone)) {
      return res.redirect('/profile?error=Enter a valid 10-digit phone number.');
    }
    if (!street?.trim() || !city?.trim() || !state?.trim()) {
      return res.redirect('/profile?error=Street, city, and state are required.');
    }
    if (!isValidPincode(pincode)) {
      return res.redirect('/profile?error=Enter a valid 6-digit PIN code.');
    }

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

    res.redirect('/profile?message=Address added!');
  } catch (error) {
    console.error('Add Address Error:', error);
    res.redirect('/profile?error=Failed to add address.');
  }
};

// Edit Existing Address
export const postEditAddress = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect('/profile?error=Invalid address ID.');
    }

    const { fullName, phone, street, city, state, pincode } = req.body;

    if (!isValidName(fullName)) {
      return res.redirect('/profile?error=Enter a valid recipient name (2–50 letters).');
    }
    if (!isValidPhone(phone)) {
      return res.redirect('/profile?error=Enter a valid 10-digit phone number.');
    }
    if (!street?.trim() || !city?.trim() || !state?.trim()) {
      return res.redirect('/profile?error=Street, city, and state are required.');
    }
    if (!isValidPincode(pincode)) {
      return res.redirect('/profile?error=Enter a valid 6-digit PIN code.');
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

    res.redirect('/profile?message=Address updated!');
  } catch (error) {
    console.error('Edit Address Error:', error);
    res.redirect('/profile?error=Failed to update address.');
  }
};

// Delete Address
export const postDeleteAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.redirect('/profile?error=Invalid address ID.');
    }

    await Address.findOneAndDelete({ _id: req.params.id, userId: req.session.user.id });
    res.redirect('/profile?message=Address deleted.');
  } catch (error) {
    console.error('Delete Address Error:', error);
    res.redirect('/profile?error=Failed to delete address.');
  }
};

// Set Default Address
export const postSetDefaultAddress = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.redirect('/profile?error=Invalid address ID.');
    }

    const userId = req.session.user.id;
    await Address.updateMany({ userId }, { $set: { isDefault: false } });
    await Address.findOneAndUpdate({ _id: req.params.id, userId }, { $set: { isDefault: true } });

    res.redirect('/profile?message=Default address updated!');
  } catch (error) {
    console.error('Default Address Error:', error);
    res.redirect('/profile?error=Failed to set default address.');
  }
};