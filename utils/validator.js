import { PROFILE_ERRORS } from './errorConstants.js';

export const isValidEmail = (email) => {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || trimmed.includes('..')) return false;

  const [localPart, domainPart] = trimmed.split('@');
  if (!localPart || !domainPart || localPart.length > 64) return false;

  const domainLabels = domainPart.split('.');
  if (domainLabels.length < 2) return false;
  const tld = domainLabels[domainLabels.length - 1];
  if (!tld || tld.length < 2) return false;

  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
};

export const isValidName = (name) => {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  // 2–50 characters, only English letters (A-Z, a-z) with single spaces between words
  return /^[a-zA-Z]{2,}(?:\s[a-zA-Z]+)*$/.test(trimmed) && trimmed.length <= 50;
};

export const isValidPhone = (phone) => {
  if (!phone || typeof phone !== 'string') return false;
  // Accepts 10-digit mobile numbers (optional +91 or 0 prefix)
  return /^(\+91[\-\s]?)?[0]?[6-9]\d{9}$/.test(phone.trim());
};

export const isStrongPassword = (password) => {
  if (!password || typeof password !== 'string') return false;
  // Min 8 chars, at least 1 uppercase, 1 lowercase, 1 number, 1 special char
  return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/.test(password);
};

export const isValidOtp = (otp) => {
  if (!otp || typeof otp !== 'string') return false;
  return /^\d{6}$/.test(otp.trim());
};

export const isValidStreet = (street) => {
  if (!street || typeof street !== 'string') return false;
  const trimmed = street.trim();
  // 5–120 chars, must include at least one letter (blocks "-----", "12345" or spaces)
  return /^(?=.*[a-zA-Z])[a-zA-Z0-9\s,./#&'():-]{5,120}$/.test(trimmed);
};

export const isValidPlace = (value) => {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  // City / State: 2–50 English letters, allowing names like "Jammu & Kashmir"
  return /^[a-zA-Z]{2,}(?:[\s.&-]+[a-zA-Z]+)*$/.test(trimmed) && trimmed.length <= 50;
};

export const isValidPincode = (pincode) => {
  if (!pincode || typeof pincode !== 'string') return false;
  // 6-digit Indian PIN code (starts with 1–9)
  return /^[1-9]\d{5}$/.test(pincode.trim());
};

// Checks an address form and returns the clean values to save
export const validateAddress = (input) => {
  const text = (value) => String(value || '').trim();
  const address = {
    fullName: text(input?.fullName),
    phone: text(input?.phone),
    street: text(input?.street),
    city: text(input?.city),
    state: text(input?.state),
    pincode: text(input?.pincode)
  };

  if (!isValidName(address.fullName)) return { error: PROFILE_ERRORS.INVALID_RECIPIENT_NAME };
  if (!isValidPhone(address.phone)) return { error: PROFILE_ERRORS.INVALID_PHONE_NUMBER };
  if (!isValidStreet(address.street)) return { error: PROFILE_ERRORS.INVALID_STREET };
  if (!isValidPlace(address.city)) return { error: PROFILE_ERRORS.INVALID_CITY };
  if (!isValidPlace(address.state)) return { error: PROFILE_ERRORS.INVALID_STATE };
  if (!isValidPincode(address.pincode)) return { error: PROFILE_ERRORS.INVALID_PINCODE };

  // Save only the 10 digits, without +91 or 0
  address.phone = address.phone.replace(/\D/g, '').slice(-10);
  return { address };
};
