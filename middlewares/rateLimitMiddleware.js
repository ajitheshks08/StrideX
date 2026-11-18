import rateLimit from 'express-rate-limit';

// 1. Limiter for Login & Registration (Max 10 attempts per 15 minutes)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes in milliseconds
  max: 10,                  // Limit each IP to 10 requests per window
  handler: (req, res) => {
    // Render a clean message instead of raw JSON text
    res.status(429).send(
      '<h3>Too many attempts!</h3><p>Please wait 15 minutes before trying again.</p><a href="/">Go Home</a>'
    );
  }
});

// 2. Strict Limiter for OTP Endpoints (Max 5 OTP requests per 10 minutes)
export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 5,                   // Prevents spamming your Gmail account with OTPs
  handler: (req, res) => {
    res.status(429).send(
      '<h3>Too many OTP requests!</h3><p>Please wait 10 minutes before requesting another code.</p><a href="/">Go Home</a>'
    );
  }
});